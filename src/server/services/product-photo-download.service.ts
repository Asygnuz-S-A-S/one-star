import "server-only"
import { Zip, ZipPassThrough } from "fflate"
import { NEXT_IMAGE_REMOTE_PATTERNS } from "@/lib/image-optimization"
import {
  findBrandsWithPublishedPhotos,
  findPublishedProductsWithPhotos,
} from "@/server/repositories/product-photo-download.repository"

/**
 * Descarga en ZIP de las fotos de los productos publicados, para que el equipo de contenido
 * las baje cuando quiera desde el admin. El ZIP se arma en el servidor y sale en streaming
 * (la CSP del admin no deja al navegador pedir las fotos a Cloudinary): una carpeta por marca
 * y otra por producto, con las fotos numeradas en el orden de la tienda (la 01 es la principal).
 */

export interface PhotoBrandOption {
  id: string
  name: string
  products: number
}

/** Una foto del ZIP: `path` es la ruta sin extensión (la pone el tipo de la respuesta). */
export interface PhotoZipEntry {
  path: string
  url: string
}

export interface PhotoZipDownload {
  fileName: string
  photos: number
  stream: ReadableStream<Uint8Array>
}

export interface DownloadedPhoto {
  bytes: Uint8Array
  contentType: string | null
}

export type PhotoFetcher = (url: string, signal: AbortSignal) => Promise<DownloadedPhoto>

/** Se lanza cuando ya hay demasiados ZIP armándose a la vez en el servidor. */
export class PhotoZipBusyError extends Error {
  constructor() {
    super("Ya hay otras descargas de fotos en curso. Intenta de nuevo en un momento.")
    this.name = "PhotoZipBusyError"
  }
}

type ProductWithPhotos = Awaited<ReturnType<typeof findPublishedProductsWithPhotos>>[number]

const MAX_NAME_LENGTH = 80
const FETCH_TIMEOUT_MS = 30_000
/** Las fotos reales pesan menos de 1 MB; el tope evita que una URL pesada llene la memoria. */
export const MAX_PHOTO_BYTES = 15 * 1024 * 1024
/** Fotos que se piden por adelantado mientras se escribe la actual en el ZIP. */
const PREFETCH = 4
/** ZIP que se pueden estar armando a la vez en este proceso. */
export const MAX_ACTIVE_ZIPS = 2
/** Si quien descarga no pide más en este tiempo, se corta la descarga y se libera el cupo. */
export const IDLE_TIMEOUT_MS = 60_000
const ALLOWED_PHOTO_HOSTS = new Set(NEXT_IMAGE_REMOTE_PATTERNS.map((pattern) => pattern.hostname))
const EXTENSION_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/gif": "gif",
}
const PHOTO_EXTENSIONS = new Set(Object.values(EXTENSION_BY_TYPE))
export const FAILED_PHOTOS_FILE = "fotos-que-no-se-pudieron-descargar.txt"

let activeZips = 0

export async function listPhotoDownloadBrands(): Promise<PhotoBrandOption[]> {
  const brands = await findBrandsWithPublishedPhotos()
  return brands.map((brand) => ({ id: brand.id, name: brand.name, products: brand._count.products }))
}

/**
 * Nombre seguro para una carpeta o un archivo del ZIP. Queda en ASCII («Ñandú» → «Nandu»):
 * algunos descompresores ignoran la marca UTF-8 del ZIP y dañan las tildes y la ñ.
 */
export function safeZipName(value: string): string {
  const cleaned = value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7e]+/g, "-")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .replace(/^[.\s-]+|[.\s]+$/g, "")
  return cleaned || "sin-nombre"
}

/** Parte del nombre del archivo descargado: «New Balance» → «new-balance». */
function fileNamePart(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

/**
 * Solo se descargan URLs absolutas `https` de los hosts de imágenes permitidos, sin puerto ni
 * credenciales. Así el servidor nunca pide una dirección interna o arbitraria que alguien haya
 * guardado como foto. Se valida al armar la lista y otra vez justo antes de cada descarga.
 */
export function isDownloadablePhotoUrl(value: string): boolean {
  if (/[\s\\]/.test(value)) return false
  try {
    const url = new URL(value)
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      ALLOWED_PHOTO_HOSTS.has(url.hostname)
    )
  } catch {
    return false
  }
}

/** Extensión según el tipo que devolvió el servidor; si no lo dice, la de la URL; si no, jpg. */
export function photoExtension(contentType: string | null, url: string): string {
  const fromType = EXTENSION_BY_TYPE[contentType?.split(";")[0]?.trim().toLowerCase() ?? ""]
  if (fromType) return fromType
  const fromUrl = /\.([a-z0-9]+)$/i.exec(new URL(url).pathname)?.[1]?.toLowerCase()
  if (fromUrl === "jpeg") return "jpg"
  return fromUrl && PHOTO_EXTENSIONS.has(fromUrl) ? fromUrl : "jpg"
}

/** Lista de fotos del ZIP: `Marca/<referencia> - <nombre>/01`, en el orden de la tienda. */
export function buildPhotoZipEntries(products: ProductWithPhotos[]) {
  const entries: PhotoZipEntry[] = []
  const skipped: string[] = []
  // En minúsculas: macOS y Windows no distinguen «NIKE/» de «Nike/» al extraer.
  const usedFolders = new Set<string>()

  for (const product of products) {
    const baseFolder = `${safeZipName(product.brand?.name ?? "Sin marca")}/${safeZipName(`${product.slug} - ${product.name}`)}`
    let folder = baseFolder
    for (let copy = 2; usedFolders.has(folder.toLowerCase()); copy++) folder = `${baseFolder} (${copy})`
    usedFolders.add(folder.toLowerCase())

    let number = 0
    for (const image of product.images) {
      if (!isDownloadablePhotoUrl(image.url)) {
        skipped.push(`${folder}: ${image.url}`)
        continue
      }
      number += 1
      entries.push({ path: `${folder}/${String(number).padStart(2, "0")}`, url: image.url })
    }
  }

  return { entries, skipped }
}

/** Lee el cuerpo contando bytes y corta apenas pasa el tope, venga o no con Content-Length. */
async function readLimited(response: Response, limit: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length"))
  if (Number.isFinite(declared) && declared > limit) {
    await response.body?.cancel()
    throw new Error("Foto demasiado grande")
  }
  if (!response.body) return new Uint8Array(0)

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > limit) {
      await reader.cancel()
      throw new Error("Foto demasiado grande")
    }
    chunks.push(value)
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

export const fetchPhotoBytes: PhotoFetcher = async (url, signal) => {
  if (!isDownloadablePhotoUrl(url)) throw new Error("URL de foto no permitida")
  // Sin seguir redirecciones: la URL ya se validó y una redirección podría llevar a otro host.
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]),
    redirect: "error",
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`HTTP ${response.status}`)
  }
  return { bytes: await readLimited(response, MAX_PHOTO_BYTES), contentType: response.headers.get("content-type") }
}

/**
 * Genera el ZIP foto por foto. Las fotos ya vienen comprimidas, así que se guardan sin volver
 * a comprimir. Una foto que no se puede bajar no frena la descarga: queda anotada en un .txt
 * dentro del ZIP. El stream se lee a demanda, así que el servidor no acumula el ZIP en memoria.
 */
async function* zipChunks(
  entries: PhotoZipEntry[],
  skipped: string[],
  fetchPhoto: PhotoFetcher,
  signal: AbortSignal
) {
  const chunks: Uint8Array[] = []
  const state: { error: Error | null } = { error: null }
  const zip = new Zip((error, chunk) => {
    if (error) state.error = error
    else chunks.push(chunk)
  })
  const failed = [...skipped]
  const load = (entry: PhotoZipEntry) => fetchPhoto(entry.url, signal).catch(() => null)
  const queue: (Promise<DownloadedPhoto | null> | null)[] = entries.slice(0, PREFETCH).map(load)

  function addFile(path: string, data: Uint8Array) {
    const file = new ZipPassThrough(path)
    zip.add(file)
    file.push(data, true)
    if (state.error) throw state.error
  }

  for (let index = 0; index < entries.length; index++) {
    const photo = await queue[index]
    queue[index] = null
    if (signal.aborted) return
    const next = entries[index + PREFETCH]
    if (next) queue.push(load(next))

    const entry = entries[index]
    if (!photo) {
      failed.push(entry.path)
      continue
    }
    addFile(`${entry.path}.${photoExtension(photo.contentType, entry.url)}`, photo.bytes)
    while (chunks.length > 0) yield chunks.shift() as Uint8Array
  }

  if (failed.length > 0) {
    addFile(FAILED_PHOTOS_FILE, new TextEncoder().encode(`${failed.join("\n")}\n`))
  }
  zip.end()
  if (state.error) throw state.error
  while (chunks.length > 0) yield chunks.shift() as Uint8Array
}

export interface ZipStreamOptions {
  /** Se llama una sola vez cuando el ZIP termina, falla, se cancela o se detiene. */
  onFinish?: () => void
  /** Señal de la petición: si la persona se va, se corta todo. */
  signal?: AbortSignal
  /** Si nadie pide el siguiente pedazo en este tiempo, se corta todo (cliente detenido o que nunca leyó). */
  idleTimeoutMs?: number
}

export function zipPhotosStream(
  entries: PhotoZipEntry[],
  skipped: string[] = [],
  fetchPhoto: PhotoFetcher = fetchPhotoBytes,
  { onFinish = () => {}, signal, idleTimeoutMs = IDLE_TIMEOUT_MS }: ZipStreamOptions = {}
): ReadableStream<Uint8Array> {
  const controller = new AbortController()
  const iterator = zipChunks(entries, skipped, fetchPhoto, controller.signal)
  let output: ReadableStreamDefaultController<Uint8Array> | null = null
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  let finished = false
  let stopped = false

  function finish() {
    if (finished) return
    finished = true
    clearTimeout(idleTimer)
    signal?.removeEventListener("abort", onRequestAbort)
    onFinish()
  }

  /** Corta las fotos en curso, el ZIP y el stream, y libera el cupo. */
  function stop(reason: string) {
    if (finished) return
    stopped = true
    controller.abort()
    finish()
    void iterator.return(undefined)
    try {
      output?.error(new Error(reason))
    } catch {
      // El stream ya estaba cerrado.
    }
  }

  function onRequestAbort() {
    stop("La persona canceló la descarga.")
  }

  function armIdleTimer() {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => stop("La descarga se detuvo sin avanzar."), idleTimeoutMs)
  }

  return new ReadableStream<Uint8Array>({
    start(stream) {
      output = stream
      if (signal?.aborted) return onRequestAbort()
      signal?.addEventListener("abort", onRequestAbort, { once: true })
      armIdleTimer()
    },
    async pull(stream) {
      clearTimeout(idleTimer)
      try {
        const { value, done } = await iterator.next()
        if (stopped) return
        if (done) {
          finish()
          stream.close()
        } else {
          stream.enqueue(value)
          armIdleTimer()
        }
      } catch (error) {
        if (stopped) return
        finish()
        stream.error(error)
      }
    },
    async cancel() {
      // Si la persona cierra la descarga, se cortan también las fotos que se estaban bajando.
      controller.abort()
      finish()
      await iterator.return(undefined)
    },
  })
}

export interface CreatePhotoZipOptions {
  brandId?: string
  /** Señal de la petición: si la persona se va antes de terminar, se libera el cupo. */
  signal?: AbortSignal
  now?: Date
  fetchPhoto?: PhotoFetcher
}

/**
 * ZIP con las fotos de todas las marcas o de una; `null` si la consulta no trae ninguna foto.
 * Si todas las fotos están en hosts no permitidos, el ZIP solo trae el .txt que las lista.
 * Lanza {@link PhotoZipBusyError} si ya se están armando {@link MAX_ACTIVE_ZIPS} ZIP a la vez.
 * El cupo se libera siempre: al terminar, fallar, cancelar, si la persona se va o si la
 * descarga deja de avanzar ({@link IDLE_TIMEOUT_MS}).
 */
export async function createProductPhotosZip({
  brandId,
  signal,
  now = new Date(),
  fetchPhoto = fetchPhotoBytes,
}: CreatePhotoZipOptions = {}): Promise<PhotoZipDownload | null> {
  const products = await findPublishedProductsWithPhotos(brandId)
  const { entries, skipped } = buildPhotoZipEntries(products)
  if (entries.length === 0 && skipped.length === 0) return null
  if (activeZips >= MAX_ACTIVE_ZIPS) throw new PhotoZipBusyError()

  const brandPart = brandId ? `-${fileNamePart(products[0].brand?.name ?? "marca") || "marca"}` : ""
  // Fecha de Colombia (en-CA da AAAA-MM-DD): después de las 7 p. m. la UTC ya es mañana.
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(now)
  activeZips += 1
  return {
    fileName: `fotos-one-star${brandPart}-${date}.zip`,
    photos: entries.length,
    stream: zipPhotosStream(entries, skipped, fetchPhoto, {
      signal,
      onFinish: () => {
        activeZips -= 1
      },
    }),
  }
}
