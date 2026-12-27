import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const repo = vi.hoisted(() => ({
  findProductsForPhotosByReferences: vi.fn(),
  appendProductImagesRecord: vi.fn(),
  reorderProductImagesRecord: vi.fn(),
  removeProductImagesRecord: vi.fn(),
}))
vi.mock("../../repositories/product.repository", () => repo)

const {
  addProductPhotosByReference,
  lookupProductsByReference,
  removeProductPhotosByReference,
  reorderProductPhotosByReference,
} = await import("../product-photos.service")

const FOTO = (n: number) => `https://res.cloudinary.com/onestar/image/upload/v1/one-star/productos/foto-${n}.png`

function product(overrides: Record<string, unknown> = {}) {
  return {
    id: "p1",
    slug: "VN000D3HY28",
    name: "TENIS VANS OLD SKOOL NEGRO/BLANCO",
    isPublished: false,
    images: [],
    variants: [
      { sku: "VN000D3HY28_8", stock: 3, color: "NEGRO" },
      { sku: "VN000D3HY28_9", stock: -2, color: "NEGRO" },
    ],
    ...overrides,
  }
}

/** Foto ya cargada en la galería. */
function img(n: number, position: number, color: string | null = "NEGRO") {
  return { id: `img-${n}`, url: FOTO(n), position, color }
}

beforeEach(() => {
  repo.findProductsForPhotosByReferences.mockReset()
  repo.appendProductImagesRecord.mockReset()
  repo.reorderProductImagesRecord.mockReset()
  repo.removeProductImagesRecord.mockReset()
})

describe("addProductPhotosByReference", () => {
  it("agrega las fotos en orden y publica el producto que tiene stock web", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([product()])

    const result = await addProductPhotosByReference({ referencia: "VN000D3HY28", fotos: [FOTO(1), FOTO(2)] })

    expect(repo.appendProductImagesRecord).toHaveBeenCalledWith(
      "p1",
      [
        { url: FOTO(1), alt: "TENIS VANS OLD SKOOL NEGRO/BLANCO", position: 0, color: "NEGRO" },
        { url: FOTO(2), alt: "TENIS VANS OLD SKOOL NEGRO/BLANCO", position: 1, color: "NEGRO" },
      ],
      true
    )
    expect(result).toMatchObject({
      fotosAgregadas: 2, totalFotos: 2, stockWeb: 3, publicado: true, color: "NEGRO", estado: "Publicado.",
    })
  })

  it("no publica un producto sin stock web, pero sí le deja las fotos", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([product({ variants: [{ sku: "VN000D3HY28_8", stock: 0, color: "NEGRO" }] })])

    const result = await addProductPhotosByReference({ referencia: "VN000D3HY28", fotos: [FOTO(1)] })

    expect(repo.appendProductImagesRecord).toHaveBeenCalledWith("p1", expect.any(Array), false)
    expect(result).toMatchObject({ publicado: false, estado: "Sin publicar: no tiene stock web." })
  })

  it("nunca borra ni repite fotos: agrega al final las que no tenía", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([
      product({ isPublished: true, images: [img(1, 0), img(2, 4)] }),
    ])

    const result = await addProductPhotosByReference({ referencia: "VN000D3HY28", fotos: [FOTO(2), FOTO(3), FOTO(3)] })

    expect(repo.appendProductImagesRecord).toHaveBeenCalledWith(
      "p1",
      [{ url: FOTO(3), alt: expect.any(String), position: 5, color: "NEGRO" }],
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
    await expect(
      addProductPhotosByReference({ referencia: "VN000D3HY28", fotos: ["https://user:pass@res.cloudinary.com/x/a.png"] })
    ).rejects.toThrow()
    expect(repo.appendProductImagesRecord).not.toHaveBeenCalled()
  })

  it("acepta fotos subidas al almacenamiento de Cloudflare", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([product()])
    const cf = "https://fotos-onestar.fotos-onestar.workers.dev/u/productos/abc123def456.webp"
    await addProductPhotosByReference({ referencia: "VN000D3HY28", fotos: [cf], publicar: false })
    expect(repo.appendProductImagesRecord).toHaveBeenCalledWith("p1", [expect.objectContaining({ url: cf })], false)
  })

  it("falla claro si la referencia no existe o es ambigua", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([])
    await expect(addProductPhotosByReference({ referencia: "NOEXISTE", fotos: [FOTO(1)] })).rejects.toThrow(/No hay ningún producto/)

    repo.findProductsForPhotosByReferences.mockResolvedValue([
      product({ id: "a", slug: "otro-a", variants: [{ sku: "REF_8", stock: 1, color: "NEGRO" }] }),
      product({ id: "b", slug: "otro-b", variants: [{ sku: "REF_9", stock: 1, color: "NEGRO" }] }),
    ])
    await expect(addProductPhotosByReference({ referencia: "REF", fotos: [FOTO(1)] })).rejects.toThrow(/varios productos/)
  })
})

describe("color de las fotos nuevas", () => {
  const mixto = [
    { sku: "VN000EANFSM_10", stock: 1, color: "AZUL" },
    { sku: "VN000EANFSM_7.5", stock: 0, color: "Beige" },
    { sku: "VN000EANFSM_8", stock: 0, color: "beige" },
    { sku: "VN000EANFSM_9", stock: 1, color: "Azul" },
    { sku: "VN000EANFSM_9.5", stock: 1, color: "azul" },
  ]

  it("usa el color con más tallas sin importar mayúsculas, con la primera grafía", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([product({ slug: "VN000EANFSM", variants: mixto })])
    const result = await addProductPhotosByReference({ referencia: "VN000EANFSM", fotos: [FOTO(1)] })
    expect(repo.appendProductImagesRecord.mock.calls[0][1][0]).toMatchObject({ color: "AZUL" })
    expect(result.color).toBe("AZUL")
  })

  it("en empate usa el primer color de las tallas", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([
      product({
        variants: [
          { sku: "VN000D3HY28_8", stock: 1, color: "Blanco" },
          { sku: "VN000D3HY28_9", stock: 1, color: "Negro" },
        ],
      }),
    ])
    const result = await addProductPhotosByReference({ referencia: "VN000D3HY28", fotos: [FOTO(1)] })
    expect(result.color).toBe("Blanco")
  })

  it("queda sin color solo si ninguna talla tiene color", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([
      product({ variants: [{ sku: "VN000D3HY28_8", stock: 1, color: null }, { sku: "VN000D3HY28_9", stock: 1, color: " " }] }),
    ])
    const result = await addProductPhotosByReference({ referencia: "VN000D3HY28", fotos: [FOTO(1)] })
    expect(repo.appendProductImagesRecord.mock.calls[0][1][0]).toMatchObject({ color: null })
    expect(result.color).toBeNull()
  })

  it("acepta un color pedido que sea del producto y lo guarda con la grafía de las tallas", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([product({ slug: "VN000EANFSM", variants: mixto })])
    const result = await addProductPhotosByReference({ referencia: "VN000EANFSM", fotos: [FOTO(1)], color: "BEIGE" })
    expect(result.color).toBe("Beige")
  })

  it("rechaza un color que no es del producto y dice cuáles hay", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([product({ slug: "VN000EANFSM", variants: mixto })])
    await expect(
      addProductPhotosByReference({ referencia: "VN000EANFSM", fotos: [FOTO(1)], color: "Rojo" })
    ).rejects.toThrow("El color Rojo no es de este producto. Colores disponibles: AZUL, Beige.")
    expect(repo.appendProductImagesRecord).not.toHaveBeenCalled()
  })
})

describe("reorderProductPhotosByReference", () => {
  const galeria = () => product({ isPublished: true, images: [img(2, 1), img(1, 0), img(3, 2), img(4, 3)] })

  it("pone primero las fotos enviadas y deja las demás en su orden actual", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([galeria()])

    const result = await reorderProductPhotosByReference({ referencia: "VN000D3HY28", fotos: [FOTO(3)] })

    expect(repo.reorderProductImagesRecord).toHaveBeenCalledWith("p1", ["img-3", "img-1", "img-2", "img-4"])
    expect(result).toEqual({ referencia: "VN000D3HY28", slug: "VN000D3HY28", fotos: [FOTO(3), FOTO(1), FOTO(2), FOTO(4)] })
  })

  it("acepta el orden completo y no repite fotos enviadas dos veces", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([galeria()])

    await reorderProductPhotosByReference({ referencia: "VN000D3HY28", fotos: [FOTO(4), FOTO(3), FOTO(4), FOTO(2), FOTO(1)] })

    expect(repo.reorderProductImagesRecord).toHaveBeenCalledWith("p1", ["img-4", "img-3", "img-2", "img-1"])
  })

  it("falla si una foto no es del producto", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([galeria()])
    await expect(
      reorderProductPhotosByReference({ referencia: "VN000D3HY28", fotos: [FOTO(1), FOTO(9)] })
    ).rejects.toThrow(`Estas fotos no son del producto VN000D3HY28: ${FOTO(9)}`)
    expect(repo.reorderProductImagesRecord).not.toHaveBeenCalled()
  })
})

describe("removeProductPhotosByReference", () => {
  it("quita las fotos pedidas y renumera las que quedan", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([
      product({ isPublished: true, images: [img(1, 0), img(2, 3), img(3, 5)] }),
    ])

    const result = await removeProductPhotosByReference({ referencia: "VN000D3HY28", fotos: [FOTO(2)] })

    expect(repo.removeProductImagesRecord).toHaveBeenCalledWith("p1", ["img-2"], ["img-1", "img-3"])
    expect(result).toEqual({ referencia: "VN000D3HY28", slug: "VN000D3HY28", quitadas: 1, fotos: [FOTO(1), FOTO(3)] })
  })

  it("un producto publicado no puede quedar sin fotos", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([
      product({ isPublished: true, images: [img(1, 0), img(2, 1)] }),
    ])
    await expect(
      removeProductPhotosByReference({ referencia: "VN000D3HY28", fotos: [FOTO(1), FOTO(2)] })
    ).rejects.toThrow("El producto está publicado: debe quedar con al menos una foto.")
    expect(repo.removeProductImagesRecord).not.toHaveBeenCalled()
  })

  it("a un producto sin publicar sí se le pueden quitar todas", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([product({ images: [img(1, 0)] })])
    const result = await removeProductPhotosByReference({ referencia: "VN000D3HY28", fotos: [FOTO(1)] })
    expect(repo.removeProductImagesRecord).toHaveBeenCalledWith("p1", ["img-1"], [])
    expect(result).toMatchObject({ quitadas: 1, fotos: [] })
  })

  it("falla si una foto no es del producto", async () => {
    repo.findProductsForPhotosByReferences.mockResolvedValue([product({ images: [img(1, 0)] })])
    await expect(
      removeProductPhotosByReference({ referencia: "VN000D3HY28", fotos: [FOTO(7)] })
    ).rejects.toThrow(/no son del producto/)
    expect(repo.removeProductImagesRecord).not.toHaveBeenCalled()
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
