import "server-only"
import { randomBytes } from "node:crypto"
import { realpathSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { IStorageAdapter, UploadOptions, UploadResult } from "../ports/storage.port"

/**
 * Sube archivos al Worker `fotos-onestar` de Cloudflare (bucket R2 detrás).
 *
 * Contrato del Worker:
 *   PUT {FOTOS_BASE_URL}/u/{carpeta}/{nombre}.{ext}
 *   Authorization: Bearer {FOTOS_UPLOAD_SECRET} · Content-Type real · cuerpo = bytes (máx. 30 MB)
 *   201 { key, url } · 400 clave o tipo inválido · 401 secreto malo · 413 muy grande
 *
 * Las fotos JPG/PNG/AVIF/WebP/HEIC se convierten a WebP (lado largo máx. 2400 px) porque, a
 * diferencia de Cloudinary, este host no optimiza al servir: lo que se sube es lo que descarga
 * el cliente. GIF, video y PDF pasan tal cual.
 */

export const MAX_UPLOAD_BYTES = 30 * 1024 * 1024
export const MAX_IMAGE_SIDE = 2400
const WEBP_QUALITY = 85
const UPLOAD_TIMEOUT_MS = 60_000
const REMOTE_FETCH_TIMEOUT_MS = 30_000

/** Tipo MIME → extensión que acepta el Worker. */
const PASS_THROUGH: Record<string, string> = {
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "application/pdf": "pdf",
}

/** Imágenes que se pueden subir sin convertir si sharp no está disponible. */
const RAW_IMAGE_FALLBACK: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/avif": "avif",
  "image/webp": "webp",
}

/** Imágenes que se convierten a WebP con sharp. */
const CONVERTIBLE = new Set(["image/jpeg", "image/png", "image/avif", "image/webp", "image/heic", "image/heif", "image/tiff"])

/** Extensión de la URL → tipo MIME, para descargas remotas que no dicen su tipo. */
const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  pdf: "application/pdf",
}

interface SharpPipeline {
  rotate(): SharpPipeline
  resize(options: { width: number; height: number; fit: "inside"; withoutEnlargement: boolean }): SharpPipeline
  webp(options: { quality: number }): SharpPipeline
  metadata(): Promise<{ format?: string; width?: number; height?: number }>
  toBuffer(): Promise<Buffer>
}
export type SharpFactory = (input: Buffer, options?: { failOn?: "none" }) => SharpPipeline

/**
 * sharp viene con Next (lo usa el optimizador de imágenes) pero no es dependencia directa: con
 * pnpm no se resuelve desde la raíz. Se busca primero junto a la app y luego junto a `next`.
 * `null` = no está; quien llama sube el original.
 */
export function loadSharp(cwd: string = process.cwd()): SharpFactory | null {
  const bases = [path.join(cwd, "package.json"), path.join(cwd, "node_modules", "next", "package.json")]
  for (const base of bases) {
    try {
      const real = realpathSync(base)
      const mod = createRequire(real)("sharp") as SharpFactory | { default: SharpFactory }
      return typeof mod === "function" ? mod : mod.default
    } catch {
      // Sigue con la siguiente ubicación.
    }
  }
  return null
}

interface CloudflareAdapterDeps {
  fetch?: typeof fetch
  sharp?: SharpFactory | null
  randomName?: () => string
}

interface FileData {
  mime: string
  bytes: Buffer
}

function normalizeMime(value: string | null | undefined): string {
  return (value ?? "").split(";")[0].trim().toLowerCase()
}

/** `one-star/productos` → `productos`. Solo minúsculas, números y guiones (lo exige el Worker). */
export function folderSlug(folder?: string): string {
  const last = (folder ?? "").split("/").filter(Boolean).pop() ?? ""
  const slug = last
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
  return slug || "productos"
}

/** Hosts que nunca se descargan desde el servidor (red local o del propio servidor). */
function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "")
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const [a, b] = host.split(".").map(Number)
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
  }
  // IPv6 literal: solo se aceptan nombres de dominio.
  return host.includes(":")
}

export class CloudflareAdapter implements IStorageAdapter {
  private readonly baseUrl: string
  private readonly secret: string
  private readonly fetchImpl: typeof fetch
  private readonly sharpOverride: SharpFactory | null | undefined
  private readonly randomName: () => string

  constructor(deps: CloudflareAdapterDeps = {}) {
    const base = process.env.FOTOS_BASE_URL?.trim()
    const secret = process.env.FOTOS_UPLOAD_SECRET?.trim()
    if (!base || !secret) {
      throw new Error(
        "El almacenamiento de fotos en Cloudflare no está configurado. Faltan variables de entorno (FOTOS_BASE_URL, FOTOS_UPLOAD_SECRET)."
      )
    }
    let parsed: URL
    try {
      parsed = new URL(base)
    } catch {
      throw new Error("FOTOS_BASE_URL no es una URL válida.")
    }
    const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1"
    if (parsed.protocol !== "https:" && !(isLocal && parsed.protocol === "http:")) {
      throw new Error("FOTOS_BASE_URL debe empezar por https://")
    }
    this.baseUrl = base.replace(/\/+$/, "")
    this.secret = secret
    this.fetchImpl = deps.fetch ?? fetch
    this.sharpOverride = deps.sharp
    this.randomName = deps.randomName ?? (() => randomBytes(12).toString("hex"))
  }

  async uploadImage(source: string, options?: UploadOptions): Promise<UploadResult> {
    const file = source.startsWith("data:") ? this.decodeDataUri(source) : await this.downloadRemote(source)
    if (file.bytes.length === 0) throw new Error("El archivo está vacío.")
    if (file.bytes.length > MAX_UPLOAD_BYTES) throw new Error("El archivo no puede superar los 30 MB.")

    const prepared = await this.prepare(file)
    const key = `u/${folderSlug(options?.folder)}/${this.randomName()}.${prepared.ext}`
    return this.put(key, prepared.mime, prepared.bytes)
  }

  private decodeDataUri(dataUri: string): FileData {
    const match = /^data:([^;,]+)(?:;[^,]*)?;base64,([\s\S]*)$/.exec(dataUri)
    if (!match) throw new Error("El archivo no llegó en un formato válido (se esperaba base64).")
    return { mime: normalizeMime(match[1]), bytes: Buffer.from(match[2], "base64") }
  }

  /** La herramienta MCP `subir_imagen` manda una URL pública: se descarga aquí y se sube igual. */
  private async downloadRemote(source: string): Promise<FileData> {
    let url: URL
    try {
      url = new URL(source)
    } catch {
      throw new Error("La URL del archivo no es válida.")
    }
    if (url.protocol !== "https:" || url.username || url.password || isPrivateHost(url.hostname)) {
      throw new Error("Solo se descargan archivos de URLs https públicas.")
    }

    let response: Response
    try {
      response = await this.fetchImpl(url, { redirect: "follow", signal: AbortSignal.timeout(REMOTE_FETCH_TIMEOUT_MS) })
    } catch {
      throw new Error("No se pudo descargar el archivo de esa URL.")
    }
    const finalUrl = response.url ? new URL(response.url) : url
    if (finalUrl.protocol !== "https:" || isPrivateHost(finalUrl.hostname)) {
      throw new Error("Solo se descargan archivos de URLs https públicas.")
    }
    if (!response.ok) throw new Error(`No se pudo descargar el archivo (HTTP ${response.status}).`)
    const declared = Number(response.headers.get("content-length") ?? 0)
    if (declared > MAX_UPLOAD_BYTES) throw new Error("El archivo no puede superar los 30 MB.")

    const bytes = Buffer.from(await response.arrayBuffer())
    let mime = normalizeMime(response.headers.get("content-type"))
    if (!mime || mime === "application/octet-stream" || mime === "binary/octet-stream") {
      const ext = url.pathname.split(".").pop()?.toLowerCase() ?? ""
      mime = MIME_BY_EXTENSION[ext] ?? mime
    }
    return { mime, bytes }
  }

  private sharp(): SharpFactory | null {
    return this.sharpOverride !== undefined ? this.sharpOverride : loadSharp()
  }

  private async prepare(file: FileData): Promise<{ mime: string; ext: string; bytes: Buffer }> {
    const passThrough = PASS_THROUGH[file.mime]
    if (passThrough) return { mime: file.mime, ext: passThrough, bytes: file.bytes }

    if (!CONVERTIBLE.has(file.mime)) {
      throw new Error(`Tipo de archivo no soportado (${file.mime || "desconocido"}). Usa JPG, PNG, WebP, AVIF, GIF, MP4, WebM, MOV o PDF.`)
    }

    const sharp = this.sharp()
    if (sharp) {
      try {
        const meta = await sharp(file.bytes, { failOn: "none" }).metadata()
        const longest = Math.max(meta.width ?? 0, meta.height ?? 0)
        // Ya es WebP y del tamaño correcto: volver a comprimir solo perdería calidad.
        if (meta.format === "webp" && longest > 0 && longest <= MAX_IMAGE_SIDE) {
          return { mime: "image/webp", ext: "webp", bytes: file.bytes }
        }
        const bytes = await sharp(file.bytes, { failOn: "none" })
          .rotate()
          .resize({ width: MAX_IMAGE_SIDE, height: MAX_IMAGE_SIDE, fit: "inside", withoutEnlargement: true })
          .webp({ quality: WEBP_QUALITY })
          .toBuffer()
        return { mime: "image/webp", ext: "webp", bytes }
      } catch (error: unknown) {
        console.warn("[storage:cloudflare] No se pudo convertir la imagen a WebP; se sube el original.", error)
      }
    }

    const rawExt = RAW_IMAGE_FALLBACK[file.mime]
    if (!rawExt) {
      throw new Error("No se pudo convertir la imagen (HEIC/TIFF). Expórtala como JPG o PNG y vuelve a subirla.")
    }
    return { mime: file.mime, ext: rawExt, bytes: file.bytes }
  }

  private async put(key: string, mime: string, bytes: Buffer): Promise<UploadResult> {
    let response: Response
    try {
      response = await this.fetchImpl(`${this.baseUrl}/${key}`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${this.secret}`, "Content-Type": mime },
        body: new Uint8Array(bytes),
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
      })
    } catch {
      throw new Error("No hubo conexión con el servidor de fotos (Cloudflare). Intenta de nuevo.")
    }

    if (response.status === 401 || response.status === 403) {
      throw new Error("El servidor de fotos rechazó la clave de subida (revisa FOTOS_UPLOAD_SECRET).")
    }
    if (response.status === 413) throw new Error("El archivo no puede superar los 30 MB.")
    if (response.status === 400) {
      const detail = await response.text().catch(() => "")
      throw new Error(`El servidor de fotos rechazó el archivo${detail ? `: ${detail.slice(0, 200)}` : "."}`)
    }
    if (!response.ok) throw new Error(`No se pudo subir el archivo (HTTP ${response.status}).`)

    const body = (await response.json().catch(() => null)) as { url?: unknown } | null
    const fallback = `${this.baseUrl}/${key}`
    const url = typeof body?.url === "string" && body.url.startsWith(`${this.baseUrl}/`) ? body.url : fallback
    return { url, publicId: key }
  }
}
