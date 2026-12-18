import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { strFromU8, unzipSync } from "fflate"

vi.mock("server-only", () => ({}))
vi.mock("@/lib/site-url", () => ({ getSiteUrl: () => "https://tienda.test" }))

const repo = vi.hoisted(() => ({
  findBrandsWithPublishedPhotos: vi.fn(),
  findPublishedProductsWithPhotos: vi.fn(),
}))
vi.mock("@/server/repositories/product-photo-download.repository", () => repo)

import {
  FAILED_PHOTOS_FILE,
  buildPhotoZipEntries,
  createProductPhotosZip,
  isDownloadablePhotoUrl,
  listPhotoDownloadBrands,
  safeZipName,
  zipPhotosStream,
} from "../product-photo-download.service"

const CLOUDINARY = "https://res.cloudinary.com/demo/image/upload/v1/one-star/productos"

function product(overrides: Partial<{ slug: string; name: string; brand: { name: string } | null; images: { url: string }[] }> = {}) {
  return {
    slug: "MS327CTB",
    name: "TENIS NEW BALANCE HOMBRE 327 NEGRO",
    brand: { name: "New Balance" },
    images: [{ url: `${CLOUDINARY}/a.png` }],
    ...overrides,
  }
}

async function readZip(stream: ReadableStream<Uint8Array>) {
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
  return unzipSync(bytes)
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())

describe("safeZipName", () => {
  it("cambia los caracteres que Windows o macOS no aceptan en un nombre", () => {
    expect(safeZipName("Converse / Chuck: 70*")).toBe("Converse - Chuck- 70-")
  })

  it("deja el nombre en ASCII: sin tildes, la ñ como n y otros símbolos como guion", () => {
    expect(safeZipName("Tenis Ñandú Café NIÑO™")).toBe("Tenis Nandu Cafe NINO-")
  })

  it("quita puntos y espacios de los bordes y nunca queda vacío", () => {
    expect(safeZipName("  ..oculto. ")).toBe("oculto")
    expect(safeZipName("   ")).toBe("sin-nombre")
  })

  it("recorta nombres muy largos a 80 caracteres", () => {
    expect(safeZipName("x".repeat(200))).toHaveLength(80)
  })
})

describe("isDownloadablePhotoUrl", () => {
  it("acepta rutas del sitio y hosts de imágenes permitidos, y rechaza cualquier otro", () => {
    expect(isDownloadablePhotoUrl("/uploads/foto.jpg")).toBe(true)
    expect(isDownloadablePhotoUrl(`${CLOUDINARY}/a.png`)).toBe(true)
    expect(isDownloadablePhotoUrl("http://169.254.169.254/latest/meta-data")).toBe(false)
    expect(isDownloadablePhotoUrl("https://otro-sitio.com/foto.jpg")).toBe(false)
    expect(isDownloadablePhotoUrl("//res.cloudinary.com/a.png")).toBe(false)
  })
})

describe("buildPhotoZipEntries", () => {
  it("arma Marca/<referencia> - <nombre>/01.ext con las fotos en orden", () => {
    const { entries, skipped } = buildPhotoZipEntries(
      [product({ images: [{ url: `${CLOUDINARY}/a.png` }, { url: `${CLOUDINARY}/b.jpg` }] })],
      "https://tienda.test"
    )
    expect(skipped).toEqual([])
    expect(entries).toEqual([
      { path: "New Balance/MS327CTB - TENIS NEW BALANCE HOMBRE 327 NEGRO/01.png", url: `${CLOUDINARY}/a.png` },
      { path: "New Balance/MS327CTB - TENIS NEW BALANCE HOMBRE 327 NEGRO/02.jpg", url: `${CLOUDINARY}/b.jpg` },
    ])
  })

  it("vuelve absolutas las rutas del sitio y usa .jpg si la URL no trae una extensión de imagen", () => {
    const { entries } = buildPhotoZipEntries(
      [product({ brand: null, slug: "X1", name: "Media", images: [{ url: "/uploads/foto" }, { url: `${CLOUDINARY}/c.PDF` }] })],
      "https://tienda.test"
    )
    expect(entries).toEqual([
      { path: "Sin marca/X1 - Media/01.jpg", url: "https://tienda.test/uploads/foto" },
      { path: "Sin marca/X1 - Media/02.jpg", url: `${CLOUDINARY}/c.PDF` },
    ])
  })

  it("deja por fuera las fotos de hosts no permitidos sin saltarse la numeración", () => {
    const { entries, skipped } = buildPhotoZipEntries(
      [product({ images: [{ url: "https://otro-sitio.com/x.png" }, { url: `${CLOUDINARY}/a.png` }] })],
      "https://tienda.test"
    )
    expect(entries.map((entry) => entry.path)).toEqual([
      "New Balance/MS327CTB - TENIS NEW BALANCE HOMBRE 327 NEGRO/01.png",
    ])
    expect(skipped).toEqual(["New Balance/MS327CTB - TENIS NEW BALANCE HOMBRE 327 NEGRO: https://otro-sitio.com/x.png"])
  })

  it("si dos productos quedan con la misma carpeta, al segundo le agrega (2)", () => {
    const { entries } = buildPhotoZipEntries([product(), product()], "https://tienda.test")
    expect(entries[1].path).toBe("New Balance/MS327CTB - TENIS NEW BALANCE HOMBRE 327 NEGRO (2)/01.png")
  })
})

describe("zipPhotosStream", () => {
  it("mete las fotos que bajan y anota en un .txt las que no", async () => {
    const fetchPhoto = vi.fn(async (url: string) => {
      if (url.endsWith("mala.png")) throw new Error("HTTP 404")
      return new TextEncoder().encode(url)
    })
    const stream = zipPhotosStream(
      [
        { path: "Vans/Ñandú - Old Skool/01.png", url: `${CLOUDINARY}/a.png` },
        { path: "Vans/Ñandú - Old Skool/02.png", url: `${CLOUDINARY}/mala.png` },
        { path: "Vans/Ñandú - Old Skool/03.png", url: `${CLOUDINARY}/c.png` },
      ],
      ["Vans/Otro: https://otro-sitio.com/x.png"],
      fetchPhoto
    )

    const files = await readZip(stream)

    expect(Object.keys(files).sort()).toEqual([
      "Vans/Ñandú - Old Skool/01.png",
      "Vans/Ñandú - Old Skool/03.png",
      FAILED_PHOTOS_FILE,
    ])
    expect(strFromU8(files["Vans/Ñandú - Old Skool/01.png"])).toBe(`${CLOUDINARY}/a.png`)
    expect(strFromU8(files[FAILED_PHOTOS_FILE])).toBe(
      "Vans/Otro: https://otro-sitio.com/x.png\nVans/Ñandú - Old Skool/02.png\n"
    )
    expect(fetchPhoto).toHaveBeenCalledTimes(3)
  })

  it("sin fallas no agrega el .txt", async () => {
    const entries = Array.from({ length: 7 }, (_, index) => ({ path: `Hoka/P/${index}.png`, url: `${CLOUDINARY}/${index}.png` }))
    const files = await readZip(zipPhotosStream(entries, [], async () => new Uint8Array([1, 2, 3])))
    expect(Object.keys(files)).toHaveLength(7)
    expect(files[FAILED_PHOTOS_FILE]).toBeUndefined()
  })

  it("si se cancela la descarga, deja de pedir fotos", async () => {
    const entries = Array.from({ length: 20 }, (_, index) => ({ path: `On/P/${index}.png`, url: `${CLOUDINARY}/${index}.png` }))
    const fetchPhoto = vi.fn(async () => new Uint8Array([1]))
    const reader = zipPhotosStream(entries, [], fetchPhoto).getReader()
    await reader.read()
    await reader.cancel()
    expect(fetchPhoto.mock.calls.length).toBeLessThan(20)
  })
})

describe("createProductPhotosZip", () => {
  it("devuelve null si no hay fotos que descargar", async () => {
    repo.findPublishedProductsWithPhotos.mockResolvedValue([])
    await expect(createProductPhotosZip()).resolves.toBeNull()
  })

  it("nombra el archivo con la marca y la fecha, y baja las fotos sin seguir redirecciones", async () => {
    repo.findPublishedProductsWithPhotos.mockResolvedValue([product()])
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([9, 9]), { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)

    const download = await createProductPhotosZip("brand-nb", new Date("2026-12-18T15:00:00Z"))

    expect(repo.findPublishedProductsWithPhotos).toHaveBeenCalledWith("brand-nb")
    expect(download?.fileName).toBe("fotos-one-star-new-balance-2026-12-18.zip")
    expect(download?.photos).toBe(1)
    const files = await readZip(download!.stream)
    expect(Array.from(files["New Balance/MS327CTB - TENIS NEW BALANCE HOMBRE 327 NEGRO/01.png"])).toEqual([9, 9])
    expect(fetchMock).toHaveBeenCalledWith(`${CLOUDINARY}/a.png`, expect.objectContaining({ redirect: "error" }))
  })

  it("sin marca, el archivo se llama fotos-one-star-<fecha>.zip", async () => {
    repo.findPublishedProductsWithPhotos.mockResolvedValue([product()])
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1]))))
    const download = await createProductPhotosZip(undefined, new Date("2026-12-18T15:00:00Z"))
    expect(repo.findPublishedProductsWithPhotos).toHaveBeenCalledWith(undefined)
    expect(download?.fileName).toBe("fotos-one-star-2026-12-18.zip")
  })

  it("una foto con error HTTP o demasiado grande queda en el .txt de faltantes", async () => {
    repo.findPublishedProductsWithPhotos.mockResolvedValue([
      product({ images: [{ url: `${CLOUDINARY}/a.png` }, { url: `${CLOUDINARY}/b.png` }] }),
    ])
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("a.png")
          ? new Response("no", { status: 404 })
          : new Response(new Uint8Array([1]), { headers: { "content-length": String(30 * 1024 * 1024) } })
      )
    )
    const download = await createProductPhotosZip()
    const files = await readZip(download!.stream)
    expect(Object.keys(files)).toEqual([FAILED_PHOTOS_FILE])
    expect(strFromU8(files[FAILED_PHOTOS_FILE]).trim().split("\n")).toHaveLength(2)
  })
})

describe("listPhotoDownloadBrands", () => {
  it("devuelve cada marca con su número de productos con fotos", async () => {
    repo.findBrandsWithPublishedPhotos.mockResolvedValue([
      { id: "b1", name: "Hoka", _count: { products: 35 } },
      { id: "b2", name: "New Balance", _count: { products: 11 } },
    ])
    await expect(listPhotoDownloadBrands()).resolves.toEqual([
      { id: "b1", name: "Hoka", products: 35 },
      { id: "b2", name: "New Balance", products: 11 },
    ])
  })
})
