import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("server-only", () => ({}))

vi.mock("@/server/repositories/product.repository", () => ({
  findManyProducts: vi.fn(),
  findProductCatalogCandidates: vi.fn(),
  findProductsByIds: vi.fn(),
  findProductBySlug: vi.fn(),
  findProductByIdForAdmin: vi.fn(),
  countProducts: vi.fn(),
  fetchBrands: vi.fn(),
  createProductRecord: vi.fn(),
  updateProductRecord: vi.fn(),
  deleteProductRecord: vi.fn(),
  deleteVariantsByProduct: vi.fn(),
  deleteImagesByProduct: vi.fn(),
  searchProductsByName: vi.fn(),
  runInTransaction: vi.fn(),
  updateProductWithAdminRelations: vi.fn(),
  updateProductsPublishStatus: vi.fn(),
}))

vi.mock("@/server/services/catalog-source.service", () => ({
  isErpCatalogOwner: vi.fn(async () => false),
}))

import {
  getAdminProducts,
  getProducts,
  getProductBySlug,
  getRelatedProducts,
  getUniqueBrands,
  deleteProduct,
  searchProducts,
  updateProduct,
  getCategorySectionProductFilter,
  updateProductsPublishStatus,
} from "../product.service"
import {
  findManyProducts,
  findProductCatalogCandidates,
  findProductsByIds,
  findProductBySlug,
  fetchBrands,
  deleteProductRecord,
  searchProductsByName,
  updateProductWithAdminRelations,
  countProducts,
  updateProductsPublishStatus as updateProductsPublishStatusRepository,
} from "@/server/repositories/product.repository"

const mockFindManyProducts = vi.mocked(findManyProducts)
const mockFindCatalogCandidates = vi.mocked(findProductCatalogCandidates)
const mockFindProductsByIds = vi.mocked(findProductsByIds)
const mockFindBySlug = vi.mocked(findProductBySlug)
const mockGetBrands = vi.mocked(fetchBrands)
const mockDelete = vi.mocked(deleteProductRecord)
const mockSearch = vi.mocked(searchProductsByName)
const mockUpdateWithRelations = vi.mocked(updateProductWithAdminRelations)
const mockCountProducts = vi.mocked(countProducts)
const mockUpdateProductsPublishStatus = vi.mocked(updateProductsPublishStatusRepository)

const makeDecimal = (n: number) => ({ toNumber: () => n })

const baseCategory = { id: "cat-1", name: "Zapatillas", slug: "zapatillas" }

const rawProduct = {
  id: "prod-1",
  slug: "nike-air-max",
  name: "Nike Air Max",
  brand: "Nike",
  basePrice: makeDecimal(150000),
  isOnSale: false,
  salePrice: null,
  description: "Zapatilla clásica",
  extendedDescription: null,
  videoUrl: null,
  metaTitle: null,
  metaDescription: null,
  gender: "MALE",
  categoryId: "cat-1",
  category: baseCategory,
  images: [{ id: "img-1", url: "/nike.jpg", alt: "Nike", position: 0 }],
  variants: [{ id: "var-1", sku: "NK-001", size: "42", color: "Negro", stock: 10, sizeUS: null, sizeCM: null, sizeEUR: null }],
  crossSells: [],
  createdAt: new Date("2024-01-01"),
  updatedAt: new Date("2024-06-01"),
}

describe("getCategorySectionProductFilter", () => {
  it("incluye Unisex en Hombre y Mujer sin alterar las demás categorías", () => {
    expect(getCategorySectionProductFilter("hombre")).toEqual({
      extraGenders: ["HOMBRE", "UNISEX"],
    })
    expect(getCategorySectionProductFilter("mujer")).toEqual({
      extraGenders: ["MUJER", "UNISEX"],
    })
    expect(getCategorySectionProductFilter("ninos")).toEqual({
      extraGenders: ["NINO", "NINA", "INFANTIL", "BEBE"],
    })
    expect(getCategorySectionProductFilter("accesorios")).toEqual({
      categorySlug: "accesorios",
    })
  })
})

describe("getProducts", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFindCatalogCandidates.mockResolvedValue([])
    mockFindProductsByIds.mockResolvedValue([])
  })

  const makeCandidate = (id: string, colorFamilyId: string | null = null) => ({
    id,
    colorFamilyId,
    images: [{ id: `img-${id}` }],
    variants: [{ stock: 10 }],
  })

  it("filtra la marca \"On\" por nombre exacto o slug, sin coincidir con Converse", async () => {
    await getProducts({ marca: "On" }, 5)
    const where = mockFindCatalogCandidates.mock.calls[0][0] as { brand?: unknown }
    expect(where.brand).toEqual({
      is: {
        OR: [
          { name: { equals: "On", mode: "insensitive" } },
          { slug: "on" },
        ],
      },
    })
  })

  it("con 4 letras o más la marca también acepta el inicio del nombre", async () => {
    await getProducts({ marca: "New Balance" }, 5)
    const where = mockFindCatalogCandidates.mock.calls[0][0] as { brand?: unknown }
    expect(where.brand).toEqual({
      is: {
        OR: [
          { name: { equals: "New Balance", mode: "insensitive" } },
          { slug: "new-balance" },
          { name: { startsWith: "New Balance", mode: "insensitive" } },
        ],
      },
    })
  })

  it("retorna productos y total correctamente", async () => {
    mockFindCatalogCandidates.mockResolvedValue([makeCandidate("prod-1")])
    mockFindProductsByIds.mockResolvedValue([rawProduct] as never)

    const result = await getProducts({})
    expect(result.total).toBe(1)
    expect(result.products).toHaveLength(1)
    expect(result.products[0].slug).toBe("nike-air-max")
  })

  it("consulta únicamente productos habilitados para la tienda online", async () => {
    await getProducts({ categorySlug: "accesorios" })

    expect(mockFindCatalogCandidates).toHaveBeenCalledWith(
      {
        isPublished: true,
        category: { slug: "accesorios" },
      },
      [{ createdAt: "desc" }, { id: "asc" }]
    )
  })

  it("traduce ?genero=mujer a los géneros MUJER y UNISEX", async () => {
    await getProducts({ genero: "mujer" })

    expect(mockFindCatalogCandidates).toHaveBeenCalledWith(
      { isPublished: true, gender: { in: ["MUJER", "UNISEX"] } },
      [{ createdAt: "desc" }, { id: "asc" }]
    )
  })

  it("dentro de una sección, ?genero= solo puede restringir", async () => {
    await getProducts({ extraGenders: ["MUJER", "UNISEX"], genero: "unisex" })

    expect(mockFindCatalogCandidates).toHaveBeenCalledWith(
      { isPublished: true, gender: { in: ["UNISEX"] } },
      [{ createdAt: "desc" }, { id: "asc" }]
    )
  })

  it("ignora un ?genero= desconocido y conserva la sección", async () => {
    await getProducts({ extraGenders: ["HOMBRE", "UNISEX"], genero: "robots" })

    expect(mockFindCatalogCandidates).toHaveBeenCalledWith(
      { isPublished: true, gender: { in: ["HOMBRE", "UNISEX"] } },
      [{ createdAt: "desc" }, { id: "asc" }]
    )
  })

  it("colapsa los productos de una familia antes de paginar", async () => {
    mockFindCatalogCandidates.mockResolvedValue([
      makeCandidate("prod-1", "family-1"),
      makeCandidate("prod-2", "family-1"),
      makeCandidate("prod-3", null),
    ])
    mockFindProductsByIds.mockResolvedValue([
      rawProduct,
      { ...rawProduct, id: "prod-3", slug: "adidas-forum" },
    ] as never)

    const result = await getProducts({})

    expect(result.total).toBe(2)
    expect(mockFindProductsByIds).toHaveBeenCalledWith(["prod-1", "prod-3"])
  })

  it("convierte basePrice a número", async () => {
    mockFindCatalogCandidates.mockResolvedValue([makeCandidate("prod-1")])
    mockFindProductsByIds.mockResolvedValue([rawProduct] as never)
    const { products } = await getProducts({})
    expect(products[0].basePrice).toBe(150000)
  })

  it("salePrice es null cuando no hay oferta", async () => {
    mockFindCatalogCandidates.mockResolvedValue([makeCandidate("prod-1")])
    mockFindProductsByIds.mockResolvedValue([rawProduct] as never)
    const { products } = await getProducts({})
    expect(products[0].salePrice).toBeNull()
    expect(products[0].isOnSale).toBe(false)
  })

  it("pagina las unidades visibles después de colapsar familias", async () => {
    mockFindCatalogCandidates.mockResolvedValue(
      Array.from({ length: 13 }, (_, index) => makeCandidate(`prod-${index + 1}`))
    )
    await getProducts({ page: "2" }, 12)
    expect(mockFindProductsByIds).toHaveBeenCalledWith(["prod-13"])
  })

  it("la página mínima es 1 aunque se pase 0 o negativo", async () => {
    mockFindCatalogCandidates.mockResolvedValue([makeCandidate("prod-1")])
    await getProducts({ page: "0" }, 10)
    expect(mockFindProductsByIds).toHaveBeenCalledWith(["prod-1"])
  })
})

describe("getAdminProducts", () => {
  beforeEach(() => vi.clearAllMocks())

  it("combina categoría, marca, publicación y agotados mediante filtros exactos", async () => {
    mockFindManyProducts.mockResolvedValue([])
    mockCountProducts.mockResolvedValue(0)

    await getAdminProducts({
      categoryId: "cat-1",
      brandId: "brand-1",
      status: "inactive",
      hasStock: "no",
      page: "1",
    }, 20)

    const expectedWhere = {
      categoryId: "cat-1",
      brandId: "brand-1",
      isPublished: false,
      variants: { none: { stock: { gt: 0 } } },
    }
    expect(mockFindManyProducts).toHaveBeenCalledWith(
      expectedWhere,
      [{ createdAt: "desc" }, { id: "asc" }],
      20,
      0
    )
    expect(mockCountProducts).toHaveBeenCalledWith(expectedWhere)
  })

  it("aplica stock, talla y color sobre la misma variante", async () => {
    mockFindManyProducts.mockResolvedValue([])
    mockCountProducts.mockResolvedValue(0)

    await getAdminProducts({
      hasStock: "yes",
      talla: "42",
      color: "Negro",
    }, 20)

    expect(mockFindManyProducts).toHaveBeenCalledWith(
      {
        variants: {
          some: {
            stock: { gt: 0 },
            size: "42",
            color: { contains: "Negro", mode: "insensitive" },
          },
        },
      },
      [{ createdAt: "desc" }, { id: "asc" }],
      20,
      0
    )
  })

  it("mantiene visibles todos los productos aunque pertenezcan a la misma familia de colores", async () => {
    mockFindManyProducts.mockResolvedValue([
      { ...rawProduct, id: "prod-1", colorFamilyId: "family-1" },
      { ...rawProduct, id: "prod-2", slug: "nike-air-max-blanco", colorFamilyId: "family-1" },
    ] as never)
    mockCountProducts.mockResolvedValue(2)

    const result = await getAdminProducts({ page: "1" }, 20)

    expect(result.total).toBe(2)
    expect(result.products.map((product) => product.id)).toEqual(["prod-1", "prod-2"])
    expect(mockFindManyProducts).toHaveBeenCalledWith(
      {},
      [{ createdAt: "desc" }, { id: "asc" }],
      20,
      0
    )
  })
})

describe("updateProductsPublishStatus", () => {
  it("rechaza una actualización parcial de la selección", async () => {
    mockUpdateProductsPublishStatus.mockResolvedValue({ count: 1 })

    await expect(
      updateProductsPublishStatus(["prod-1", "prod-2"], false)
    ).rejects.toThrow("No se pudieron actualizar todos los productos seleccionados.")
  })
})

describe("getProductBySlug", () => {
  beforeEach(() => vi.clearAllMocks())

  it("retorna el DTO cuando el producto existe", async () => {
    mockFindBySlug.mockResolvedValue(rawProduct as never)
    const result = await getProductBySlug("nike-air-max")
    expect(result).not.toBeNull()
    expect(result!.name).toBe("Nike Air Max")
  })

  it("retorna null cuando el slug no existe", async () => {
    mockFindBySlug.mockResolvedValue(null)
    const result = await getProductBySlug("no-existe")
    expect(result).toBeNull()
  })

  it("trata como inexistente un producto deshabilitado para la tienda online", async () => {
    mockFindBySlug.mockResolvedValue({
      ...rawProduct,
      isPublished: false,
    } as never)

    const result = await getProductBySlug("producto-interno")

    expect(result).toBeNull()
  })

  it("incluye variantes y la categoría en el DTO", async () => {
    mockFindBySlug.mockResolvedValue(rawProduct as never)
    const result = await getProductBySlug("nike-air-max")
    expect(result!.variants).toHaveLength(1)
    expect(result!.category.slug).toBe("zapatillas")
  })

  it("incluye los productos hermanos de la familia de colores", async () => {
    mockFindBySlug.mockResolvedValue({
      ...rawProduct,
      colorFamily: {
        products: [
          rawProduct,
          {
            ...rawProduct,
            id: "prod-2",
            slug: "nike-air-max-blanco",
            name: "Nike Air Max Blanco",
            images: [{ id: "img-2", url: "/nike-white.jpg", alt: "Nike blanco", position: 0, color: "Blanco" }],
            variants: [{ ...rawProduct.variants[0], id: "var-2", sku: "NK-002", color: "Blanco" }],
          },
        ],
      },
    } as never)

    const result = await getProductBySlug("nike-air-max")

    expect(result!.colorSiblings).toEqual([
      expect.objectContaining({
        id: "prod-2",
        slug: "nike-air-max-blanco",
        variants: [expect.objectContaining({ color: "Blanco" })],
      }),
    ])
  })

  it("no publica hermanos de color deshabilitados para la tienda", async () => {
    mockFindBySlug.mockResolvedValue({
      ...rawProduct,
      colorFamily: {
        products: [
          rawProduct,
          {
            ...rawProduct,
            id: "prod-offline",
            slug: "nike-air-max-oculto",
            isPublished: false,
          },
        ],
      },
    } as never)

    const result = await getProductBySlug("nike-air-max")

    expect(result!.colorSiblings).toEqual([])
  })
})

describe("getUniqueBrands", () => {
  it("delega directamente al repositorio", async () => {
    mockGetBrands.mockResolvedValue(["Nike", "Adidas"])
    const brands = await getUniqueBrands()
    expect(brands).toEqual(["Nike", "Adidas"])
  })
})

describe("getRelatedProducts", () => {
  it("excluye productos deshabilitados de las recomendaciones públicas", async () => {
    mockFindManyProducts.mockResolvedValue([])

    await getRelatedProducts("category", "actual", 4)

    expect(mockFindManyProducts).toHaveBeenCalledWith(
      {
        categoryId: "category",
        isPublished: true,
        NOT: { slug: "actual" },
      },
      { createdAt: "desc" },
      16,
      0
    )
  })

  it("no repite el mismo modelo en varios colores", async () => {
    mockFindManyProducts.mockResolvedValue([
      { ...rawProduct, id: "a", slug: "a", name: "Go Run Glide" },
      { ...rawProduct, id: "b", slug: "b", name: "GO RUN GLIDE " },
      { ...rawProduct, id: "c", slug: "c", name: "Aero Razor" },
    ] as never)

    const result = await getRelatedProducts("category", "actual", 4)

    expect(result.map((p) => p.id)).toEqual(["a", "c"])
  })
})

describe("deleteProduct", () => {
  it("llama al repositorio con el id correcto", async () => {
    mockDelete.mockResolvedValue(undefined as never)
    await deleteProduct("prod-1")
    expect(mockDelete).toHaveBeenCalledWith("prod-1")
  })
})

describe("searchProducts", () => {
  it("retorna resultados del repositorio", async () => {
    mockSearch.mockResolvedValue([{
      id: "prod-1",
      slug: "nike-air-max",
      name: "Nike Air Max",
      basePrice: makeDecimal(150000),
      brandId: "brand-1",
      brand: { name: "Nike" },
      colorFamilyId: null,
      images: [{ url: "/nike.jpg" }],
      variants: [{ color: "Negro" }],
    }] as never)
    const result = await searchProducts("nike")
    expect(result[0].name).toBe("Nike Air Max")
    expect(result[0].color).toBe("Negro")
  })

  it("pasa el excludeId al repositorio", async () => {
    mockSearch.mockResolvedValue([])
    await searchProducts("adidas", "prod-exclude")
    expect(mockSearch).toHaveBeenCalledWith("adidas", "prod-exclude")
  })
})

describe("updateProduct", () => {
  it("delega el guardado transaccional sin recrear las variantes ERP", async () => {
    mockUpdateWithRelations.mockResolvedValue(rawProduct as never)

    await updateProduct("prod-1", {
      name: "Nike Air Max",
      slug: "nike-air-max",
      brandId: null,
      gender: null,
      categoryId: "cat-1",
      basePrice: 150_000,
      isOnSale: false,
      availableOnline: true,
      availableInStores: true,
      isPublished: true,
      variants: [
        {
          sku: "NK-001",
          size: "42",
          color: "Negro",
          stock: 10,
          inventory: [],
        },
      ],
      images: [],
    })

    expect(mockUpdateWithRelations).toHaveBeenCalledWith(
      "prod-1",
      expect.objectContaining({
        variants: [expect.objectContaining({ sku: "NK-001" })],
      }),
      { isErpCatalogOwner: false }
    )
  })
})
