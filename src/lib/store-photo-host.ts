/**
 * Dónde guarda la tienda SUS propias fotos. Una sola lista para validadores, optimización de
 * imágenes y herramientas del admin: nunca incluye hosts de terceros (Unsplash, Nike…).
 *
 * - Cloudinary: fotos históricas (la cuenta `ljyyhmry` se deshabilitó en dic. 2026).
 * - Cloudflare: Worker `fotos-onestar`. Fotos migradas en /p, /h, /b, /c y subidas nuevas en /u.
 *
 * Sin `server-only`: lo usan también componentes del cliente y next.config.
 */
export const CLOUDINARY_PHOTOS_HOST = "res.cloudinary.com"
export const CLOUDFLARE_PHOTOS_HOST = "fotos-onestar.fotos-onestar.workers.dev"

export const STORE_PHOTO_HOSTS: readonly string[] = [CLOUDINARY_PHOTOS_HOST, CLOUDFLARE_PHOTOS_HOST]

/** Host del servidor de fotos configurado (FOTOS_BASE_URL), si es distinto del de siempre. */
function configuredPhotosHost(): string | null {
  const base = typeof process !== "undefined" ? process.env?.FOTOS_BASE_URL : undefined
  if (!base) return null
  try {
    const url = new URL(base)
    return url.protocol === "https:" ? url.hostname : null
  } catch {
    return null
  }
}

/** `true` si la URL es https, sin usuario/clave ni puerto, y apunta a un host de fotos de la tienda. */
export function isStorePhotoUrl(value: string): boolean {
  try {
    const url = new URL(value.trim())
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false
    return STORE_PHOTO_HOSTS.includes(url.hostname) || url.hostname === configuredPhotosHost()
  } catch {
    return false
  }
}
