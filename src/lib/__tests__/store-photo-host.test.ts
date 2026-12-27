import { afterEach, describe, expect, it, vi } from "vitest"
import { CLOUDFLARE_PHOTOS_HOST, isStorePhotoUrl, STORE_PHOTO_HOSTS } from "../store-photo-host"
import { NEXT_IMAGE_REMOTE_PATTERNS } from "../image-optimization"

describe("isStorePhotoUrl", () => {
  afterEach(() => vi.unstubAllEnvs())

  it("acepta fotos de la tienda en Cloudflare y en Cloudinary", () => {
    expect(isStorePhotoUrl(`https://${CLOUDFLARE_PHOTOS_HOST}/p/foto.webp`)).toBe(true)
    expect(isStorePhotoUrl(`https://${CLOUDFLARE_PHOTOS_HOST}/u/productos/abc12345.webp`)).toBe(true)
    expect(isStorePhotoUrl("https://res.cloudinary.com/x/image/upload/v1/a.jpg")).toBe(true)
  })

  it("rechaza terceros, http, credenciales, puertos y texto que no es URL", () => {
    expect(isStorePhotoUrl("https://images.unsplash.com/photo-1")).toBe(false)
    expect(isStorePhotoUrl(`http://${CLOUDFLARE_PHOTOS_HOST}/p/foto.webp`)).toBe(false)
    expect(isStorePhotoUrl(`https://user:pass@${CLOUDFLARE_PHOTOS_HOST}/p/foto.webp`)).toBe(false)
    expect(isStorePhotoUrl(`https://${CLOUDFLARE_PHOTOS_HOST}:8443/p/foto.webp`)).toBe(false)
    expect(isStorePhotoUrl(`https://${CLOUDFLARE_PHOTOS_HOST}.evil.com/p/foto.webp`)).toBe(false)
    expect(isStorePhotoUrl("no es una url")).toBe(false)
  })

  it("acepta además el host configurado en FOTOS_BASE_URL (dominio propio a futuro)", () => {
    expect(isStorePhotoUrl("https://fotos.tiendaonestar.com/u/productos/abc12345.webp")).toBe(false)
    vi.stubEnv("FOTOS_BASE_URL", "https://fotos.tiendaonestar.com")
    expect(isStorePhotoUrl("https://fotos.tiendaonestar.com/u/productos/abc12345.webp")).toBe(true)
    vi.stubEnv("FOTOS_BASE_URL", "http://inseguro.com")
    expect(isStorePhotoUrl("https://inseguro.com/a.webp")).toBe(false)
  })

  it("los hosts de la tienda están en remotePatterns de next/image", () => {
    const hosts = NEXT_IMAGE_REMOTE_PATTERNS.map((p) => p.hostname)
    for (const host of STORE_PHOTO_HOSTS) expect(hosts).toContain(host)
  })
})
