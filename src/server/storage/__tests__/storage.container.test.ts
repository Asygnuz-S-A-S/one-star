import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("cloudinary", () => ({ v2: { config: vi.fn(), uploader: { upload: vi.fn() } } }))

async function freshContainer() {
  vi.resetModules()
  return import("../storage.container")
}

describe("getStorageAdapter", () => {
  beforeEach(() => {
    vi.stubEnv("FOTOS_BASE_URL", "https://fotos-onestar.fotos-onestar.workers.dev")
    vi.stubEnv("FOTOS_UPLOAD_SECRET", "s")
    vi.stubEnv("CLOUDINARY_CLOUD_NAME", "c")
    vi.stubEnv("CLOUDINARY_API_KEY", "k")
    vi.stubEnv("CLOUDINARY_API_SECRET", "s")
  })
  afterEach(() => vi.unstubAllEnvs())

  it("con STORAGE_PROVIDER=cloudflare usa el Worker de Cloudflare", async () => {
    vi.stubEnv("STORAGE_PROVIDER", "cloudflare")
    const { getStorageAdapter } = await freshContainer()
    expect(getStorageAdapter().constructor.name).toBe("CloudflareAdapter")
  })

  it("sin STORAGE_PROVIDER usa Cloudflare si FOTOS_BASE_URL está configurada", async () => {
    vi.stubEnv("STORAGE_PROVIDER", "")
    const { getStorageAdapter } = await freshContainer()
    expect(getStorageAdapter().constructor.name).toBe("CloudflareAdapter")
  })

  it("sin nada de Cloudflare cae a Cloudinary por compatibilidad", async () => {
    vi.stubEnv("STORAGE_PROVIDER", "")
    vi.stubEnv("FOTOS_BASE_URL", "")
    const { getStorageAdapter } = await freshContainer()
    expect(getStorageAdapter().constructor.name).toBe("CloudinaryAdapter")
  })

  it("rechaza proveedores desconocidos", async () => {
    vi.stubEnv("STORAGE_PROVIDER", "dropbox")
    const { getStorageAdapter } = await freshContainer()
    expect(() => getStorageAdapter()).toThrow(/no soportado/)
  })
})
