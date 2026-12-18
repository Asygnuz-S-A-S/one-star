import "server-only"
import { Zip, ZipPassThrough } from "fflate"
import { canUseNextImageOptimization } from "@/lib/image-optimization"
import { absoluteUrl } from "@/lib/seo/product-seo"
import { getSiteUrl } from "@/lib/site-url"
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

export interface PhotoZipEntry {
  path: string
  url: string
}

export interface PhotoZipDownload {
  fileName: string
  photos: number
  stream: ReadableStream<Uint8Array>
}

type ProductWithPhotos = Awaited<ReturnType<typeof findPublishedProductsWithPhotos>>[number]
type PhotoFetcher = (url: string) => Promise<Uint8Array>

const MAX_NAME_LENGTH = 80
const FETCH_TIMEOUT_MS = 30_000
const MAX_PHOTO_BYTES = 25 * 1024 * 1024
/** Fotos que se piden por adelantado mientras se escribe la actual en el ZIP. */
const PREFETCH = 4
const PHOTO_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp", "avif", "gif"])
export const FAILED_PHOTOS_FILE = "fotos-que-no-se-pudieron-descargar.txt"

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

function photoExtension(url: string): string {
  const extension = /\.([a-z0-9]+)$/i.exec(new URL(url).pathname)?.[1]?.toLowerCase()
  return extension && PHOTO_EXTENSIONS.has(extension) ? extension : "jpg"
}

/**
 * Solo se descargan fotos propias (rutas del sitio) o de los hosts de imágenes permitidos.
 * Así el servidor nunca pide una URL arbitraria que alguien haya guardado como foto.
 */
export function isDownloadablePhotoUrl(url: string): boolean {
  return canUseNextImageOptimization(url)
}

/** Lista de archivos del ZIP: `Marca/<referencia> - <nombre>/01.png`, en el orden de la tienda. */
export function buildPhotoZipEntries(products: ProductWithPhotos[], siteUrl: string) {
  const entries: PhotoZipEntry[] = []
  const skipped: string[] = []
  const usedFolders = new Set<string>()

  for (const product of products) {
    const baseFolder = `${safeZipName(product.brand?.name ?? "Sin marca")}/${safeZipName(`${product.slug} - ${product.name}`)}`
    let folder = baseFolder
    for (let copy = 2; usedFolders.has(folder); copy++) folder = `${baseFolder} (${copy})`
    usedFolders.add(folder)

    let number = 0
    for (const image of product.images) {
      if (!isDownloadablePhotoUrl(image.url)) {
        skipped.push(`${folder}: ${image.url}`)
        continue
      }
      const url = absoluteUrl(image.url, siteUrl)
      number += 1
      entries.push({ path: `${folder}/${String(number).padStart(2, "0")}.${photoExtension(url)}`, url })
    }
  }

  return { entries, skipped }
}

async function fetchPhotoBytes(url: string): Promise<Uint8Array> {
  // Sin seguir redirecciones: la URL ya se validó y una redirección podría llevar a otro host.
  const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: "error" })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  if (Number(response.headers.get("content-length") ?? 0) > MAX_PHOTO_BYTES) throw new Error("Foto demasiado grande")
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength > MAX_PHOTO_BYTES) throw new Error("Foto demasiado grande")
  return bytes
}

/**
 * Genera el ZIP foto por foto. Las fotos ya vienen comprimidas, así que se guardan sin volver
 * a comprimir. Una foto que no se puede bajar no frena la descarga: queda anotada en un .txt
 * dentro del ZIP. El stream se lee a demanda, así que el servidor no acumula el ZIP en memoria.
 */
async function* zipChunks(entries: PhotoZipEntry[], skipped: string[], fetchPhoto: PhotoFetcher) {
  const chunks: Uint8Array[] = []
  const state: { error: Error | null } = { error: null }
  const zip = new Zip((error, chunk) => {
    if (error) state.error = error
    else chunks.push(chunk)
  })
  const failed = [...skipped]
  const load = (entry: PhotoZipEntry) => fetchPhoto(entry.url).catch(() => null)
  const queue: (Promise<Uint8Array | null> | null)[] = entries.slice(0, PREFETCH).map(load)

  function addFile(path: string, data: Uint8Array) {
    const file = new ZipPassThrough(path)
    zip.add(file)
    file.push(data, true)
    if (state.error) throw state.error
  }

  for (let index = 0; index < entries.length; index++) {
    const data = await queue[index]
    queue[index] = null
    const next = entries[index + PREFETCH]
    if (next) queue.push(load(next))

    if (!data) {
      failed.push(entries[index].path)
      continue
    }
    addFile(entries[index].path, data)
    while (chunks.length > 0) yield chunks.shift() as Uint8Array
  }

  if (failed.length > 0) {
    addFile(FAILED_PHOTOS_FILE, new TextEncoder().encode(`${failed.join("\n")}\n`))
  }
  zip.end()
  if (state.error) throw state.error
  while (chunks.length > 0) yield chunks.shift() as Uint8Array
}

export function zipPhotosStream(
  entries: PhotoZipEntry[],
  skipped: string[] = [],
  fetchPhoto: PhotoFetcher = fetchPhotoBytes
): ReadableStream<Uint8Array> {
  const iterator = zipChunks(entries, skipped, fetchPhoto)
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await iterator.next()
        if (done) controller.close()
        else controller.enqueue(value)
      } catch (error) {
        controller.error(error)
      }
    },
    async cancel() {
      await iterator.return(undefined)
    },
  })
}

/** ZIP con las fotos de todas las marcas o de una; `null` si no hay ninguna foto que descargar. */
export async function createProductPhotosZip(brandId?: string, now = new Date()): Promise<PhotoZipDownload | null> {
  const products = await findPublishedProductsWithPhotos(brandId)
  const { entries, skipped } = buildPhotoZipEntries(products, getSiteUrl())
  if (entries.length === 0) return null

  const brandPart = brandId ? `-${fileNamePart(products[0].brand?.name ?? "marca") || "marca"}` : ""
  return {
    fileName: `fotos-one-star${brandPart}-${now.toISOString().slice(0, 10)}.zip`,
    photos: entries.length,
    stream: zipPhotosStream(entries, skipped),
  }
}
