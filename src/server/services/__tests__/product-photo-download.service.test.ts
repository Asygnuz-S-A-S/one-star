import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { strFromU8, unzipSync } from "fflate"

vi.mock("server-only", () => ({}))

const repo = vi.hoisted(() => ({
  findBrandsWithPublishedPhotos: vi.fn(),
  findPublishedProductsWithPhotos: vi.fn(),
}))
vi.mock("@/server/repositories/product-photo-download.repository", () => repo)

import {
  FAILED_PHOTOS_FILE,
  MAX_ACTIVE_ZIPS,
  MAX_PHOTO_BYTES,
  PhotoZipBusyError,
  buildPhotoZipEntries,
  createProductPhotosZip,
  fetchPhotoBytes,
  isDownloadablePhotoUrl,
  listPhotoDownloadBrands,
  photoExtension,
  safeZipName,
  zipPhotosStream,
  type PhotoFetcher,
} from "../product-photo-download.service"

const CLOUDINARY = "https://res.cloudinary.com/demo/image/upload/v1/one-star/productos"
const FOLDER = "New Balance/MS327CTB - TENIS NEW BALANCE HOMBRE 327 NEGRO"

function product(overrides: Partial<{ slug: string; name: string; brand: { name: string } | null; images: { url: string }[] }> = {}) {
  return {
    slug: "MS327CTB",
    name: "TENIS NEW BALANCE HOMBRE 327 NEGRO",
    brand: { name: "New Balance" },
    images: [{ url: `${CLOUDINARY}/a.png` }],
    ...overrides,
  }
}

const pngFetcher: PhotoFetcher = async (url) => ({ bytes: new TextEncoder().encode(url), contentType: "image/png" })

async function readZip(stream: ReadableStream<Uint8Array>) {
  return unzipSync(new Uint8Array(await new Response(stream).arrayBuffer()))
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

  it("quita puntos y espacios de los bordes, no deja subir de carpeta y nunca queda vacío", () => {
    expect(safeZipName("  ..oculto. ")).toBe("oculto")
    expect(safeZipName("../../etc")).toBe("etc")
    expect(safeZipName("   ")).toBe("sin-nombre")
  })

  it("recorta nombres muy largos a 80 caracteres", () => {
    expect(safeZipName("x".repeat(200))).toHaveLength(80)
  })
})

describe("isDownloadablePhotoUrl", () => {
  it("acepta https a los hosts de imágenes permitidos, también con el host en mayúsculas", () => {
    expect(isDownloadablePhotoUrl(`${CLOUDINARY}/a.png`)).toBe(true)
    expect(isDownloadablePhotoUrl("https://RES.CLOUDINARY.COM/demo/a.png")).toBe(true)
  })

  it.each([
    ["ruta relativa", "/uploads/foto.jpg"],
    ["ruta con barra invertida", "/\\169.254.169.254/latest/meta-data/"],
    ["ruta con tabulador", "/\t/evil.com"],
    ["sin protocolo", "//res.cloudinary.com/a.png"],
    ["http", "http://res.cloudinary.com/a.png"],
    ["puerto", "https://res.cloudinary.com:8443/a.png"],
    ["credenciales", "https://user:pw@res.cloudinary.com/a.png"],
    ["punto final en el host", "https://res.cloudinary.com./a.png"],
    ["barra invertida antes de @", "https://res.cloudinary.com\\@evil.com/a.png"],
    ["host permitido solo en el fragmento", "https://evil.com#@res.cloudinary.com/a.png"],
    ["IP interna", "https://169.254.169.254/latest/meta-data"],
    ["otro sitio", "https://otro-sitio.com/foto.jpg"],
    ["file", "file:///etc/passwd"],
    ["texto que no es URL", "foto.jpg"],
  ])("rechaza %s", (_caso, url) => {
    expect(isDownloadablePhotoUrl(url)).toBe(false)
  })
})

describe("photoExtension", () => {
  it("usa el tipo de la respuesta antes que la URL", () => {
    expect(photoExtension("image/png", `${CLOUDINARY}/a.jpg`)).toBe("png")
    expect(photoExtension("image/jpeg; charset=binary", `${CLOUDINARY}/a`)).toBe("jpg")
    expect(photoExtension("IMAGE/WEBP", `${CLOUDINARY}/a`)).toBe("webp")
  })

  it("sin tipo conocido usa la de la URL, y si no hay, jpg", () => {
    expect(photoExtension(null, `${CLOUDINARY}/a.webp`)).toBe("webp")
    expect(photoExtension("application/octet-stream", `${CLOUDINARY}/a.JPEG`)).toBe("jpg")
    expect(photoExtension(null, `${CLOUDINARY}/a.pdf`)).toBe("jpg")
    expect(photoExtension(null, `${CLOUDINARY}/a`)).toBe("jpg")
  })
})

describe("buildPhotoZipEntries", () => {
  it("arma Marca/<referencia> - <nombre>/01 con las fotos en orden", () => {
    const { entries, skipped } = buildPhotoZipEntries([
      product({ images: [{ url: `${CLOUDINARY}/a.png` }, { url: `${CLOUDINARY}/b.jpg` }] }),
    ])
    expect(skipped).toEqual([])
    expect(entries).toEqual([
      { path: `${FOLDER}/01`, url: `${CLOUDINARY}/a.png` },
      { path: `${FOLDER}/02`, url: `${CLOUDINARY}/b.jpg` },
    ])
  })

  it("un producto sin marca va a «Sin marca»", () => {
    const { entries } = buildPhotoZipEntries([product({ brand: null, slug: "X1", name: "Media" })])
    expect(entries[0].path).toBe("Sin marca/X1 - Media/01")
  })

  it("deja por fuera las fotos no permitidas sin saltarse la numeración", () => {
    const { entries, skipped } = buildPhotoZipEntries([
      product({ images: [{ url: "/uploads/vieja.png" }, { url: `${CLOUDINARY}/a.png` }] }),
    ])
    expect(entries.map((entry) => entry.path)).toEqual([`${FOLDER}/01`])
    expect(skipped).toEqual([`${FOLDER}: /uploads/vieja.png`])
  })

  it("dos carpetas que solo difieren en mayúsculas no se pisan al extraer", () => {
    const { entries } = buildPhotoZipEntries([
      product({ brand: { name: "Nike" }, slug: "MS327", name: "Tenis" }),
      product({ brand: { name: "NIKE" }, slug: "ms327", name: "TENIS" }),
    ])
    expect(entries.map((entry) => entry.path)).toEqual(["Nike/MS327 - Tenis/01", "NIKE/ms327 - TENIS (2)/01"])
  })
})

describe("zipPhotosStream", () => {
  it("mete las fotos con la extensión de su tipo y anota en un .txt las que fallan", async () => {
    const fetchPhoto = vi.fn<PhotoFetcher>(async (url) => {
      if (url.endsWith("mala")) throw new Error("HTTP 404")
      return { bytes: new TextEncoder().encode(url), contentType: url.endsWith("c") ? "image/webp" : "image/png" }
    })
    const onFinish = vi.fn()
    const stream = zipPhotosStream(
      [
        { path: "Vans/P/01", url: `${CLOUDINARY}/a` },
        { path: "Vans/P/02", url: `${CLOUDINARY}/mala` },
        { path: "Vans/P/03", url: `${CLOUDINARY}/c` },
      ],
      ["Vans/Otro: /uploads/x.png"],
      fetchPhoto,
      onFinish
    )

    const files = await readZip(stream)

    expect(Object.keys(files).sort()).toEqual(["Vans/P/01.png", "Vans/P/03.webp", FAILED_PHOTOS_FILE])
    expect(strFromU8(files["Vans/P/01.png"])).toBe(`${CLOUDINARY}/a`)
    expect(strFromU8(files[FAILED_PHOTOS_FILE])).toBe("Vans/Otro: /uploads/x.png\nVans/P/02\n")
    expect(fetchPhoto).toHaveBeenCalledTimes(3)
    expect(onFinish).toHaveBeenCalledTimes(1)
  })

  it("sin fallas no agrega el .txt", async () => {
    const entries = Array.from({ length: 7 }, (_, index) => ({ path: `Hoka/P/${index}`, url: `${CLOUDINARY}/${index}` }))
    const files = await readZip(zipPhotosStream(entries, [], pngFetcher))
    expect(Object.keys(files)).toHaveLength(7)
    expect(files[FAILED_PHOTOS_FILE]).toBeUndefined()
  })

  it("pide pocas fotos por adelantado: respeta el ritmo de quien descarga", async () => {
    const entries = Array.from({ length: 200 }, (_, index) => ({ path: `On/P/${index}`, url: `${CLOUDINARY}/${index}` }))
    const fetchPhoto = vi.fn(pngFetcher)
    const reader = zipPhotosStream(entries, [], fetchPhoto).getReader()
    await reader.read()
    await reader.read()
    expect(fetchPhoto.mock.calls.length).toBeLessThanOrEqual(8)
    await reader.cancel()
  })

  it("si se cancela la descarga, aborta las fotos en curso, no pide más y avisa una sola vez", async () => {
    const entries = Array.from({ length: 20 }, (_, index) => ({ path: `On/P/${index}`, url: `${CLOUDINARY}/${index}` }))
    const signals: AbortSignal[] = []
    const fetchPhoto = vi.fn<PhotoFetcher>(async (url, signal) => {
      signals.push(signal)
      if (url.endsWith("/0")) return { bytes: new Uint8Array([1]), contentType: "image/png" }
      // Las demás se quedan "bajando" hasta que se aborte la descarga.
      return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("abortada"))))
    })
    const onFinish = vi.fn()
    const reader = zipPhotosStream(entries, [], fetchPhoto, onFinish).getReader()

    await reader.read()
    const callsBeforeCancel = fetchPhoto.mock.calls.length
    await reader.cancel()

    expect(signals.every((signal) => signal.aborted)).toBe(true)
    expect(fetchPhoto.mock.calls.length).toBe(callsBeforeCancel)
    expect(onFinish).toHaveBeenCalledTimes(1)
  })
})

describe("fetchPhotoBytes", () => {
  const signal = new AbortController().signal

  it("no pide una URL no permitida", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    await expect(fetchPhotoBytes("https://169.254.169.254/latest", signal)).rejects.toThrow("no permitida")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("baja la foto sin seguir redirecciones, con señal de corte, y devuelve su tipo", async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([9, 9]), { headers: { "content-type": "image/png" } }))
    vi.stubGlobal("fetch", fetchMock)

    const photo = await fetchPhotoBytes(`${CLOUDINARY}/a.png`, signal)

    expect(Array.from(photo.bytes)).toEqual([9, 9])
    expect(photo.contentType).toBe("image/png")
    expect(fetchMock).toHaveBeenCalledWith(
      `${CLOUDINARY}/a.png`,
      expect.objectContaining({ redirect: "error", signal: expect.any(AbortSignal) })
    )
  })

  it("falla con una respuesta de error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 404 })))
    await expect(fetchPhotoBytes(`${CLOUDINARY}/a.png`, signal)).rejects.toThrow("HTTP 404")
  })

  it("rechaza sin leerla una foto que declara pasar el tope", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(new Uint8Array([1]), { headers: { "content-length": String(MAX_PHOTO_BYTES + 1) } }))
    )
    await expect(fetchPhotoBytes(`${CLOUDINARY}/a.png`, signal)).rejects.toThrow("demasiado grande")
  })

  it("corta una foto sin Content-Length apenas pasa el tope, sin leerla entera", async () => {
    const chunk = new Uint8Array(1024 * 1024)
    let pulled = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1
        if (pulled > 300) controller.close()
        else controller.enqueue(chunk)
      },
    })
    vi.stubGlobal("fetch", vi.fn(async () => new Response(body)))

    await expect(fetchPhotoBytes(`${CLOUDINARY}/a.png`, signal)).rejects.toThrow("demasiado grande")
    expect(pulled).toBeLessThan(MAX_PHOTO_BYTES / chunk.byteLength + 5)
  })
})

describe("createProductPhotosZip", () => {
  it("devuelve null si no hay fotos que se puedan descargar", async () => {
    repo.findPublishedProductsWithPhotos.mockResolvedValue([])
    await expect(createProductPhotosZip()).resolves.toBeNull()

    repo.findPublishedProductsWithPhotos.mockResolvedValue([product({ images: [{ url: "/uploads/x.png" }] })])
    await expect(createProductPhotosZip()).resolves.toBeNull()
  })

  it("nombra el archivo con la marca y la fecha de Colombia", async () => {
    repo.findPublishedProductsWithPhotos.mockResolvedValue([product()])

    // 19 dic a las 02:00 UTC todavía es 18 dic en Colombia.
    const download = await createProductPhotosZip("brand-nb", new Date("2026-12-19T02:00:00Z"), pngFetcher)

    expect(repo.findPublishedProductsWithPhotos).toHaveBeenCalledWith("brand-nb")
    expect(download?.fileName).toBe("fotos-one-star-new-balance-2026-12-18.zip")
    expect(download?.photos).toBe(1)
    const files = await readZip(download!.stream)
    expect(Object.keys(files)).toEqual([`${FOLDER}/01.png`])
  })

  it("sin marca, el archivo se llama fotos-one-star-<fecha>.zip", async () => {
    repo.findPublishedProductsWithPhotos.mockResolvedValue([product()])
    const download = await createProductPhotosZip(undefined, new Date("2026-12-18T15:00:00Z"), pngFetcher)
    expect(repo.findPublishedProductsWithPhotos).toHaveBeenCalledWith(undefined)
    expect(download?.fileName).toBe("fotos-one-star-2026-12-18.zip")
    await download!.stream.cancel()
  })

  it(`no arma más de ${MAX_ACTIVE_ZIPS} ZIP a la vez y libera el cupo al terminar o cancelar`, async () => {
    repo.findPublishedProductsWithPhotos.mockResolvedValue([product()])
    const open = []
    for (let index = 0; index < MAX_ACTIVE_ZIPS; index++) open.push(await createProductPhotosZip(undefined, new Date(), pngFetcher))

    await expect(createProductPhotosZip(undefined, new Date(), pngFetcher)).rejects.toBeInstanceOf(PhotoZipBusyError)

    await open[0]!.stream.cancel()
    const again = await createProductPhotosZip(undefined, new Date(), pngFetcher)
    expect(again).not.toBeNull()

    await readZip(open[1]!.stream)
    await readZip(again!.stream)
    const last = await createProductPhotosZip(undefined, new Date(), pngFetcher)
    await last!.stream.cancel()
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
