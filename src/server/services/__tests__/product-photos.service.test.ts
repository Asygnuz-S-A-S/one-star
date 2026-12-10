import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const repo = vi.hoisted(() => ({
  findProductsForPhotosByReferences: vi.fn(),
  appendProductImagesRecord: vi.fn(),
}))
vi.mock("../../repositories/product.repository", () => repo)

const { addProductPhotosByReference, lookupProductsByReference } = await import("../product-photos.service")

const FOTO = (n: number) => `https://res.cloudinary.com/onestar/image/upload/v1/one-star/productos/foto-${n}.png`

function product(overrides: Record<string, unknown> = {}) {
  return {
    id: "p1",
    slug: "VN000D3HY28",
    name: "TENIS VANS OLD SKOOL NEGRO/BLANCO",
    isPublished: false,
    images: [],
    variants: [
      { sku: "VN000D3HY28_8", stock: 3 },
      { sku: "VN000D3HY28_9", stock: -2 },
    ],
    ...overrides,
  }
}

beforeEach(() => {
  repo.findProductsForPhotosByReferences.mockReset()
  repo.appendProductImagesRecord.mockReset()
})

describe("addProductPhotosByReference", () => {
  it("agrega las fotos en orden y publica el producto que tiene stock web", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([product()])

    const result = await addProductPhotosByReference({ referencia: "VN000D3HY28", fotos: [FOTO(1), FOTO(2)] })

    expect(repo.appendProductImagesRecord).toHaveBeenCalledWith(
      "p1",
      [
        { url: FOTO(1), alt: "TENIS VANS OLD SKOOL NEGRO/BLANCO", position: 0 },
        { url: FOTO(2), alt: "TENIS VANS OLD SKOOL NEGRO/BLANCO", position: 1 },
      ],
      true
    )
    expect(result).toMatchObject({ fotosAgregadas: 2, totalFotos: 2, stockWeb: 3, publicado: true, estado: "Publicado." })
  })

  it("no publica un producto sin stock web, pero sí le deja las fotos", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([product({ variants: [{ sku: "VN000D3HY28_8", stock: 0 }] })])

    const result = await addProductPhotosByReference({ referencia: "VN000D3HY28", fotos: [FOTO(1)] })

    expect(repo.appendProductImagesRecord).toHaveBeenCalledWith("p1", expect.any(Array), false)
    expect(result).toMatchObject({ publicado: false, estado: "Sin publicar: no tiene stock web." })
  })

  it("nunca borra ni repite fotos: agrega al final las que no tenía", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([
      product({ isPublished: true, images: [{ url: FOTO(1), position: 0 }, { url: FOTO(2), position: 4 }] }),
    ])

    const result = await addProductPhotosByReference({ referencia: "VN000D3HY28", fotos: [FOTO(2), FOTO(3), FOTO(3)] })

    expect(repo.appendProductImagesRecord).toHaveBeenCalledWith(
      "p1",
      [{ url: FOTO(3), alt: expect.any(String), position: 5 }],
      false
    )
    expect(result).toMatchObject({ fotosAgregadas: 1, fotosRepetidas: 2, totalFotos: 3, estado: "Ya estaba publicado." })
  })

  it("con publicar: false solo agrega fotos", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([product()])
    await addProductPhotosByReference({ referencia: "VN000D3HY28", fotos: [FOTO(1)], publicar: false })
    expect(repo.appendProductImagesRecord).toHaveBeenCalledWith("p1", expect.any(Array), false)
  })

  it("rechaza fotos que no están en la biblioteca de la tienda", async () => {
    await expect(
      addProductPhotosByReference({ referencia: "VN000D3HY28", fotos: ["https://otro-sitio.com/foto.png"] })
    ).rejects.toThrow()
    expect(repo.appendProductImagesRecord).not.toHaveBeenCalled()
  })

  it("falla claro si la referencia no existe o es ambigua", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([])
    await expect(addProductPhotosByReference({ referencia: "NOEXISTE", fotos: [FOTO(1)] })).rejects.toThrow(/No hay ningún producto/)

    repo.findProductsForPhotosByReferences.mockResolvedValue([
      product({ id: "a", slug: "otro-a", variants: [{ sku: "REF_8", stock: 1 }] }),
      product({ id: "b", slug: "otro-b", variants: [{ sku: "REF_9", stock: 1 }] }),
    ])
    await expect(addProductPhotosByReference({ referencia: "REF", fotos: [FOTO(1)] })).rejects.toThrow(/varios productos/)
  })
})

describe("lookupProductsByReference", () => {
  it("devuelve el estado de cada referencia, incluidas las que no existen", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([product()])

    const result = await lookupProductsByReference({ referencias: ["vn000d3hy28", "NOEXISTE"] })

    expect(result).toEqual([
      { referencia: "vn000d3hy28", encontrado: true, id: "p1", nombre: "TENIS VANS OLD SKOOL NEGRO/BLANCO", slug: "VN000D3HY28", publicado: false, stockWeb: 3, fotos: 0 },
      { referencia: "NOEXISTE", encontrado: false },
    ])
  })
})
