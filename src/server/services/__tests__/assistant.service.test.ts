import { describe, expect, it, vi, beforeEach } from "vitest"

vi.mock("server-only", () => ({}))

import {
  searchAssistantProducts,
  checkAssistantStock,
  searchAssistantOrders,
  createAssistantCheckoutLink,
  resolvePublishedVariantForCheckout,
  resetAssistantVocabularyCache,
} from "../assistant.service"
import * as productService from "../product.service"
import * as leadService from "../lead.service"
import * as assistantRepo from "../../repositories/assistant.repository"
import * as trackingModule from "../../shipping/tracking"
import * as sizeGuideService from "../size-guide.service"

describe("assistant.service", () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  describe("searchAssistantProducts", () => {
    it("devuelve productos formateados según el contrato sin cantidades exactas", async () => {
      const mockProduct: productService.ProductDTO = {
        id: "prod-1",
        slug: "tenis-vans-asher-verde",
        name: "Tenis Vans Asher Verde",
        erpId: "LOG-1",
        brandId: "b-1",
        brandName: "Vans",
        brand: "Vans",
        basePrice: 249900,
        isOnSale: false,
        salePrice: null,
        description: "Desc",
        extendedDescription: null,
        videoUrl: null,
        metaTitle: null,
        metaDescription: null,
        highlights: [],
        faqs: [],
        gender: "UNISEX",
        categoryId: "cat-1",
        category: { id: "cat-1", name: "Lifestyle", slug: "lifestyle" },
        availableOnline: true,
        availableInStores: true,
        isPublished: true,
        images: [{ id: "img-1", url: "https://img.test/1.jpg", alt: "Vans", position: 0, color: "Verde" }],
        variants: [
          { id: "v-1", sku: "VN-01_6.5", size: "6.5", color: "Verde", stock: 5, inventory: [], sizeUS: null, sizeCM: null, sizeEUR: null },
          { id: "v-2", sku: "VN-01_7", size: "7", color: "Verde", stock: 2, inventory: [], sizeUS: null, sizeCM: null, sizeEUR: null },
          { id: "v-3", sku: "VN-01_8", size: "8", color: "Verde", stock: 0, inventory: [], sizeUS: null, sizeCM: null, sizeEUR: null },
        ],
        colorSiblings: [],
        crossSells: [],
        hasStock: true,
        isNew: true,
        createdAt: "2026-10-20T00:00:00.000Z",
        updatedAt: "2026-10-20T00:00:00.000Z",
      }

      const getProductsSpy = vi.spyOn(productService, "getProducts").mockResolvedValueOnce({
        products: [mockProduct],
        total: 1,
      })

      const result = await searchAssistantProducts(
        { q: "TÉNIS VÁNS", limit: 5 },
        "https://onestar.com.co"
      )

      expect(getProductsSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          q: "tenis vans", // Búsqueda sin tildes ni mayúsculas
          hasStock: "yes",
          status: "active",
        }),
        5
      )

      expect(result.total).toBe(1)
      expect(result.products).toHaveLength(1)
      const p = result.products[0]

      expect(p.name).toBe("Tenis Vans Asher Verde")
      expect(p.brand).toBe("Vans")
      expect(p.category).toBe("Lifestyle")
      expect(p.gender).toBe("unisex")
      expect(p.color).toBe("Verde")
      expect(p.price).toBe(249900)
      expect(p.salePrice).toBeNull()
      expect(p.currency).toBe("COP")
      expect(p.sizesAvailable).toEqual(["6.5", "7"]) // No incluye la talla 8 con stock 0
      expect(p.inStock).toBe(true)
      expect(p.url).toBe("https://onestar.com.co/productos/tenis-vans-asher-verde")
      expect(p.imageUrl).toBe("https://img.test/1.jpg")
      expect(p.whatsappImageUrl).toBe("https://img.test/1.jpg") // No es de Cloudinary: se deja igual
      expect(p.otherColors).toEqual([])

      // Asegurar que no se filtran cantidades exactas de stock
      expect(p).not.toHaveProperty("stock")
      expect(p).not.toHaveProperty("variants")
    })

    it("ofrece los otros colores del mismo modelo y, con talla, solo los que la tienen", async () => {
      const cld = (id: string) => `https://res.cloudinary.com/demo/image/upload/v1/one-star/productos/${id}.jpg`
      const sibling = (id: string, slug: string, color: string, sizes: Array<[string, number]>) => ({
        id, slug, name: `Tenis Vans Asher ${color}`, brandId: "b-1", brandName: "Vans", brand: "Vans",
        basePrice: 249900, isOnSale: false, salePrice: null,
        images: [{ id: `img-${id}`, url: cld(id), alt: "", position: 0, color }],
        variants: sizes.map(([size, stock], i) => ({
          id: `${id}-${i}`, sku: `${slug}_${size}`, size, color, stock, inventory: [], sizeUS: null, sizeCM: null, sizeEUR: null,
        })),
      })
      const beige = {
        id: "p-beige", slug: "vans-asher-beige", name: "Tenis Vans Asher Beige", brandName: "Vans", brand: "Vans",
        basePrice: 249900, isOnSale: false, salePrice: null, gender: "UNISEX",
        category: { id: "c", name: "Lifestyle", slug: "lifestyle" },
        images: [{ id: "i", url: cld("beige"), alt: "", position: 0, color: "Beige" }],
        variants: [{ id: "v", sku: "B_8", size: "8", color: "Beige", stock: 2 }],
        colorSiblings: [
          sibling("p-verde", "vans-asher-verde", "Verde", [["8", 1], ["9", 3]]),
          sibling("p-negro", "vans-asher-negro", "Negro", [["9", 2], ["8", 0]]),
        ],
      } as unknown as productService.ProductDTO
      vi.spyOn(productService, "getProducts").mockResolvedValue({ products: [beige], total: 1 })

      const sinTalla = await searchAssistantProducts({ q: "vans asher", limit: 5 }, "https://onestar.com.co/")
      const p = sinTalla.products[0]
      expect(p.whatsappImageUrl).toBe(
        "https://res.cloudinary.com/demo/image/upload/c_limit,w_1200,h_1200/q_auto:best,f_jpg/v1/one-star/productos/beige.jpg"
      )
      expect(p.otherColors.map((c) => c.color)).toEqual(["Verde", "Negro"])
      expect(p.otherColors[0]).toEqual({
        color: "Verde",
        name: "Tenis Vans Asher Verde",
        price: 249900,
        originalPrice: null,
        salePrice: null,
        sizesAvailable: ["8", "9"],
        url: "https://onestar.com.co/productos/vans-asher-verde",
        imageUrl: cld("p-verde"),
        whatsappImageUrl:
          "https://res.cloudinary.com/demo/image/upload/c_limit,w_1200,h_1200/q_auto:best,f_jpg/v1/one-star/productos/p-verde.jpg",
      })
      expect(p.otherColors[1].sizesAvailable).toEqual(["9"]) // la talla 8 sin stock no se ofrece

      const talla8 = await searchAssistantProducts({ q: "vans asher", size: "8", limit: 5 }, "https://onestar.com.co")
      expect(talla8.products[0].otherColors.map((c) => c.color)).toEqual(["Verde"])
    })

    it("si la búsqueda exacta no encuentra nada, repite con menos palabras y lo avisa", async () => {
      type GetProductsResult = Awaited<ReturnType<typeof productService.getProducts>>
      const vacio = { products: [], total: 0 } as unknown as GetProductsResult
      const conUno = {
        products: [{
          id: "p-70", slug: "converse-chuck-70-hi", name: "TENIS CONVERSE CHUCK 70 HI", brandName: "Converse", brand: "Converse",
          basePrice: 389900, isOnSale: false, salePrice: null, gender: "UNISEX", category: { id: "c", name: "Lifestyle", slug: "lifestyle" },
          images: [], variants: [{ id: "v", sku: "C70_8", size: "8", color: "Negro", stock: 3 }],
        }],
        total: 1,
      } as unknown as GetProductsResult
      const spy = vi
        .spyOn(productService, "getProducts")
        .mockResolvedValueOnce(vacio)
        .mockResolvedValueOnce(vacio)
        .mockResolvedValueOnce(conUno)

      const result = await searchAssistantProducts({ q: "chuck 70 negra bota", limit: 5 }, "https://tiendaonestar.com")

      expect(spy.mock.calls.map((c) => c[0].q)).toEqual(["chuck 70 negra bota", "chuck 70 negra", "chuck 70"])
      expect(result.total).toBe(1)
      expect(result.relaxedQuery).toBe("chuck 70")
      expect(result.note).toContain("parecidas")
    })

    it("no relaja la búsqueda cuando sí hay resultados ni la deja vacía", async () => {
      type GetProductsResult = Awaited<ReturnType<typeof productService.getProducts>>
      const spy = vi
        .spyOn(productService, "getProducts")
        .mockResolvedValue({ products: [], total: 0 } as unknown as GetProductsResult)

      const result = await searchAssistantProducts({ q: "hoka", limit: 5 }, "https://tiendaonestar.com")

      expect(spy).toHaveBeenCalledTimes(1)
      expect(result.relaxedQuery).toBeUndefined()
      expect(result.note).toBeUndefined()
    })

    it("si no hay nada en la talla pedida busca sin talla y lo avisa", async () => {
      type GetProductsResult = Awaited<ReturnType<typeof productService.getProducts>>
      const vacio = { products: [], total: 0 } as unknown as GetProductsResult
      const nb740 = {
        products: [{
          id: "p-740", slug: "U7406Y8", name: "TENIS NEW BALANCE 740 UNISEX GRIS", brandName: "New Balance", brand: "New Balance",
          basePrice: 579900, isOnSale: false, salePrice: null, gender: "UNISEX", category: { id: "c", name: "Lifestyle", slug: "lifestyle" },
          images: [], colorSiblings: [],
          variants: [
            { id: "v7", sku: "U7406Y8_7", size: "7", color: "Gris", stock: 2 },
            { id: "v9", sku: "U7406Y8_9", size: "9", color: "Gris", stock: 1 },
          ],
        }],
        total: 1,
      } as unknown as GetProductsResult
      const spy = vi
        .spyOn(productService, "getProducts")
        .mockResolvedValueOnce(vacio)
        .mockResolvedValueOnce(nb740)

      const result = await searchAssistantProducts(
        { q: "740", brand: "New Balance", gender: "mujer", size: "4", limit: 5 },
        "https://tiendaonestar.com"
      )

      expect(spy).toHaveBeenCalledTimes(2)
      expect(spy.mock.calls[0][0]).toMatchObject({ q: "740", talla: "4", genero: "mujer" })
      expect(spy.mock.calls[1][0].talla).toBeUndefined()
      expect(spy.mock.calls[1][0]).toMatchObject({ q: "740", genero: "mujer", marca: "New Balance" })
      expect(result.total).toBe(1)
      expect(result.sizeNotAvailable).toBe("4")
      expect(result.products[0].sizesAvailable).toEqual(["7", "9"])
      expect(result.note).toContain("talla 4")
      expect(result.relaxedQuery).toBeUndefined()
    })

    it("no avisa talla agotada si tampoco hay sin talla", async () => {
      type GetProductsResult = Awaited<ReturnType<typeof productService.getProducts>>
      const spy = vi
        .spyOn(productService, "getProducts")
        .mockResolvedValue({ products: [], total: 0 } as unknown as GetProductsResult)

      const result = await searchAssistantProducts({ q: "990", size: "4", limit: 5 }, "https://tiendaonestar.com")

      expect(spy).toHaveBeenCalledTimes(2)
      expect(result.total).toBe(0)
      expect(result.sizeNotAvailable).toBeUndefined()
      expect(result.note).toBeUndefined()
    })

    it("con onSale filtra solo productos en oferta", async () => {
      const spy = vi
        .spyOn(productService, "getProducts")
        .mockResolvedValue({ products: [], total: 0, page: 1, totalPages: 0 } as unknown as Awaited<ReturnType<typeof productService.getProducts>>)

      await searchAssistantProducts({ q: "converse", onSale: true, limit: 5 }, "https://tiendaonestar.com")
      expect(spy.mock.calls[0][0]).toMatchObject({ isOnSaleOnly: true, q: "converse" })

      await searchAssistantProducts({ q: "converse", limit: 5 }, "https://tiendaonestar.com")
      expect(spy.mock.calls[1][0]).not.toHaveProperty("isOnSaleOnly")
    })

    it("devuelve en price el precio vigente con descuento igual que checkAssistantStock", async () => {
      const saleProduct: productService.ProductDTO = {
        id: "prod-sale",
        slug: "tenis-converse-vino",
        name: "Tenis Converse Chuck Taylor Lo Vino Tinto",
        erpId: "LOG-2",
        brandId: "b-2",
        brandName: "Converse",
        brand: "Converse",
        basePrice: 439000,
        isOnSale: true,
        salePrice: 395100,
        description: "Desc",
        extendedDescription: null,
        videoUrl: null,
        metaTitle: null,
        metaDescription: null,
        highlights: [],
        faqs: [],
        gender: "UNISEX",
        categoryId: "cat-1",
        category: { id: "cat-1", name: "Lifestyle", slug: "lifestyle" },
        availableOnline: true,
        availableInStores: true,
        isPublished: true,
        images: [{ id: "img-1", url: "https://img.test/converse.jpg", alt: "Converse", position: 0, color: "Vino" }],
        variants: [
          { id: "v-1", sku: "CV-5", size: "5", color: "Vino", stock: 2, inventory: [], sizeUS: null, sizeCM: null, sizeEUR: null },
        ],
        colorSiblings: [],
        crossSells: [],
        hasStock: true,
        isNew: false,
        createdAt: "2026-10-20T00:00:00.000Z",
        updatedAt: "2026-10-20T00:00:00.000Z",
      }
      vi.spyOn(productService, "getProducts").mockResolvedValueOnce({
        products: [saleProduct],
        total: 1,
      })

      const result = await searchAssistantProducts({ q: "converse", limit: 5 }, "https://tiendaonestar.com")
      expect(result.products[0].price).toBe(395100)
      expect(result.products[0].originalPrice).toBe(439000)
      expect(result.products[0].salePrice).toBe(395100)
    })
  })

  describe("guías de tallas por referencia", () => {
    const guiaOneStar = {
      id: "g1", name: "Guía de tallas Converse One Star", brandId: null, brand: null,
      imageUrl: "https://res.cloudinary.com/demo/one-star.png", chartText: "US | COL | CM\n4 | 35 | 22.5", note: "Calza grande",
      references: ["A16123"], isActive: true, createdAt: new Date(), updatedAt: new Date(),
    }

    it("searchAssistantProducts agrega sizeGuide solo al producto que tiene guía propia", async () => {
      type GetProductsResult = Awaited<ReturnType<typeof productService.getProducts>>
      const producto = (slug: string) => ({
        id: slug, slug, name: `TENIS CONVERSE ${slug}`, brandName: "Converse", brand: "Converse",
        basePrice: 300000, isOnSale: false, salePrice: null, gender: "UNISEX", category: { id: "c", name: "Lifestyle", slug: "lifestyle" },
        images: [], colorSiblings: [], variants: [{ id: `${slug}-7`, sku: `${slug}_7`, size: "7", color: "Negro", stock: 1 }],
      })
      vi.spyOn(productService, "getProducts").mockResolvedValueOnce({ products: [producto("A16123C"), producto("162050C")], total: 2 } as unknown as GetProductsResult)
      vi.spyOn(sizeGuideService, "getActiveSizeGuides").mockResolvedValue([guiaOneStar] as never)

      const result = await searchAssistantProducts({ q: "converse", limit: 5 }, "https://tiendaonestar.com")

      expect(result.products[0].sizeGuide).toEqual({
        name: "Guía de tallas Converse One Star",
        chart: "US | COL | CM\n4 | 35 | 22.5",
        note: "Calza grande",
        imageUrl: "https://res.cloudinary.com/demo/one-star.png",
      })
      expect(result.products[1]).not.toHaveProperty("sizeGuide")
    })

    it("sin productos no consulta las guías", async () => {
      vi.spyOn(productService, "getProducts").mockResolvedValue({ products: [], total: 0 } as never)
      const spy = vi.spyOn(sizeGuideService, "getActiveSizeGuides")
      await searchAssistantProducts({ q: "nada", limit: 5 }, "https://tiendaonestar.com")
      expect(spy).not.toHaveBeenCalled()
    })

    it("checkAssistantStock incluye la guía propia del producto", async () => {
      vi.spyOn(assistantRepo, "findProductForStockCheck").mockResolvedValue({
        id: "p1", slug: "A16123C", name: "TENIS CONVERSE ONE STAR", basePrice: 300000, isOnSale: false, salePrice: null,
        images: [], colorFamily: null, variants: [{ id: "v7", sku: "A16123C_7", size: "7", color: "Negro", stock: 3 }],
      } as never)
      vi.spyOn(sizeGuideService, "getActiveSizeGuides").mockResolvedValue([guiaOneStar] as never)

      const result = await checkAssistantStock({ product: "A16123C", size: "7" }, "https://tiendaonestar.com")

      expect(result?.sizeGuide?.name).toBe("Guía de tallas Converse One Star")
      expect(result?.available).toBe(true)
    })
  })

  describe("searchAssistantProducts: búsqueda tolerante", () => {
    type GetProductsResult = Awaited<ReturnType<typeof productService.getProducts>>
    const vacio = { products: [], total: 0 } as unknown as GetProductsResult
    const ultrarange = {
      products: [{
        id: "p-ur", slug: "VN000EHSEMH", name: "TENIS VANS ULTRARANGE 2.0 SE CARAMELO", brandName: "Vans", brand: "Vans",
        basePrice: 529000, isOnSale: true, salePrice: 370300, gender: "UNISEX", category: { id: "c", name: "Lifestyle", slug: "lifestyle" },
        images: [], colorSiblings: [],
        variants: [{ id: "v7", sku: "VN000EHSEMH_7", size: "7", color: "NARANJA", stock: 2 }],
      }],
      total: 1,
    } as unknown as GetProductsResult

    beforeEach(() => {
      resetAssistantVocabularyCache()
    })

    it("corrige la marca mal escrita en el texto y en brand antes de buscar", async () => {
      const spy = vi.spyOn(productService, "getProducts").mockResolvedValueOnce(ultrarange)

      const result = await searchAssistantProducts({ q: "vasn ultra range", brand: "vanz", limit: 5 }, "https://tiendaonestar.com")

      expect(spy).toHaveBeenCalledTimes(1)
      expect(spy.mock.calls[0][0]).toMatchObject({ q: "vans ultrarange", marca: "Vans" })
      expect(result.total).toBe(1)
      expect(result.note).toBeUndefined()
    })

    it("si con la marca no hay nada, busca sin marca y avisa que revise la marca", async () => {
      const spy = vi
        .spyOn(productService, "getProducts")
        .mockResolvedValueOnce(vacio) // "ultrarange" con Skechers
        .mockResolvedValueOnce(ultrarange) // sin marca

      const result = await searchAssistantProducts({ q: "ultrarange", brand: "Skechers", limit: 5 }, "https://tiendaonestar.com")

      expect(spy).toHaveBeenCalledTimes(2)
      expect(spy.mock.calls[1][0].marca).toBeUndefined()
      expect(result.total).toBe(1)
      expect(result.note).toContain("Skechers")
      expect(result.note).toContain("revisa el campo brand")
    })

    it("prueba primero sin talla y solo después sin marca", async () => {
      const spy = vi
        .spyOn(productService, "getProducts")
        .mockResolvedValueOnce(vacio) // con talla y marca
        .mockResolvedValueOnce(vacio) // sin talla
        .mockResolvedValueOnce(ultrarange) // sin marca, con talla

      const result = await searchAssistantProducts({ q: "ultrarange", brand: "Hoka", size: "7", limit: 5 }, "https://tiendaonestar.com")

      expect(spy.mock.calls.map((c) => [c[0].talla, c[0].marca])).toEqual([["7", "Hoka"], [undefined, "Hoka"], ["7", undefined]])
      expect(result.sizeNotAvailable).toBeUndefined()
      expect(result.note).toContain("Hoka")
    })

    it("corrige errores de escritura con las palabras del catálogo cuando no encuentra nada", async () => {
      const names = vi
        .spyOn(assistantRepo, "findPublishedProductNames")
        .mockResolvedValue(["TENIS VANS ULTRARANGE 2.0 SE CARAMELO", "Vans"])
      const spy = vi
        .spyOn(productService, "getProducts")
        .mockResolvedValueOnce(vacio) // "ultrarnge"
        .mockResolvedValueOnce(ultrarange) // "ultrarange"

      const result = await searchAssistantProducts({ q: "ultrarnge", limit: 5 }, "https://tiendaonestar.com")

      expect(spy.mock.calls.map((c) => c[0].q)).toEqual(["ultrarnge", "ultrarange"])
      expect(result.total).toBe(1)
      expect(result.relaxedQuery).toBe("ultrarange")
      expect(result.note).toContain("mal escrita")

      // El vocabulario se guarda: la segunda búsqueda no vuelve a leer el catálogo.
      spy.mockResolvedValueOnce(vacio).mockResolvedValueOnce(ultrarange)
      await searchAssistantProducts({ q: "ultrarnge", limit: 5 }, "https://tiendaonestar.com")
      expect(names).toHaveBeenCalledTimes(1)
    })

    it("si la corrección tampoco encuentra nada, responde vacío sin notas", async () => {
      vi.spyOn(assistantRepo, "findPublishedProductNames").mockResolvedValue(["TENIS VANS ULTRARANGE"])
      vi.spyOn(productService, "getProducts").mockResolvedValue(vacio)

      const result = await searchAssistantProducts({ q: "ultrarnge", limit: 5 }, "https://tiendaonestar.com")

      expect(result.total).toBe(0)
      expect(result.note).toBeUndefined()
    })

    it("si no puede leer el catálogo para corregir, no falla", async () => {
      vi.spyOn(assistantRepo, "findPublishedProductNames").mockRejectedValue(new Error("db caída"))
      const spy = vi.spyOn(productService, "getProducts").mockResolvedValue(vacio)

      const result = await searchAssistantProducts({ q: "clodsurfer", limit: 5 }, "https://tiendaonestar.com")

      expect(spy).toHaveBeenCalledTimes(1)
      expect(result.total).toBe(0)
    })
  })

  describe("precio de los otros colores", () => {
    it("cada color trae su propio precio y descuento, no el del producto principal", async () => {
      type GetProductsResult = Awaited<ReturnType<typeof productService.getProducts>>
      const negra = {
        id: "p-negra", slug: "162050C", name: "BOTA CONVERSE CHUCK TAYLOR 70S NEGRA", brandName: "Converse", brand: "Converse",
        basePrice: 419000, isOnSale: false, salePrice: null, gender: "UNISEX", category: { id: "c", name: "Lifestyle", slug: "lifestyle" },
        images: [], variants: [{ id: "v", sku: "162050C_9", size: "9", color: "NEGRO", stock: 2 }],
        colorSiblings: [
          {
            id: "p-cafe", slug: "A15967C", name: "BOTA CONVERSE CHUCK TAYLOR 70S CAFE UNISEX", basePrice: 429000, isOnSale: true, salePrice: 300300,
            images: [], variants: [{ id: "c9", sku: "A15967C_9", size: "9", color: "CAFE", stock: 4 }],
          },
          {
            id: "p-verde", slug: "A15971C", name: "BOTA CHUCK TAYLOR 70S VERDE PISTACHO UNISEX", basePrice: 419000, isOnSale: true, salePrice: 0,
            images: [], variants: [{ id: "g9", sku: "A15971C_9", size: "9", color: "VERDE", stock: 1 }],
          },
          {
            id: "p-sin-precio", slug: "X1", name: "OTRO COLOR SIN PRECIO",
            images: [], variants: [{ id: "x9", sku: "X1_9", size: "9", color: "AZUL", stock: 1 }],
          },
        ],
      } as unknown as productService.ProductDTO
      vi.spyOn(productService, "getProducts").mockResolvedValueOnce({ products: [negra], total: 1 } as unknown as GetProductsResult)

      const result = await searchAssistantProducts({ q: "70s", limit: 5 }, "https://tiendaonestar.com")
      const [cafe, verde, sinPrecio] = result.products[0].otherColors

      expect(result.products[0].price).toBe(419000)
      expect(cafe).toMatchObject({ name: "BOTA CONVERSE CHUCK TAYLOR 70S CAFE UNISEX", price: 300300, originalPrice: 429000, salePrice: 300300 })
      expect(verde).toMatchObject({ price: 419000, originalPrice: null, salePrice: null }) // descuento en 0 no cuenta
      expect(sinPrecio).not.toHaveProperty("price")
    })

    it("en consultar stock los otros colores también traen su precio (valores Decimal de Prisma)", async () => {
      const dec = (n: number) => ({ toNumber: () => n })
      vi.spyOn(assistantRepo, "findProductForStockCheck").mockResolvedValue({
        id: "p-negra", slug: "162050C", name: "BOTA CONVERSE CHUCK TAYLOR 70S NEGRA", basePrice: dec(419000), isOnSale: false, salePrice: null,
        images: [], variants: [{ id: "v9", sku: "162050C_9", size: "9", color: "NEGRO", stock: 2 }],
        colorFamily: {
          products: [
            {
              id: "p-cafe", slug: "A15967C", name: "BOTA CONVERSE CHUCK TAYLOR 70S CAFE UNISEX", isPublished: true,
              basePrice: dec(429000), isOnSale: true, salePrice: dec(300300),
              images: [], variants: [{ size: "9", color: "CAFE", stock: 4 }],
            },
          ],
        },
      } as never)

      const result = await checkAssistantStock({ product: "162050C", size: "9" }, "https://tiendaonestar.com")

      expect(result?.otherColors?.[0]).toMatchObject({ price: 300300, originalPrice: 429000, salePrice: 300300 })
    })
  })

  describe("checkAssistantStock", () => {
    const mockDbProduct = {
      id: "prod-1",
      slug: "vans-knu-skool",
      name: "Tenis Vans Knu Skool",
      basePrice: 429000 as unknown,
      isOnSale: false,
      salePrice: null as unknown,
      isPublished: true,
      variants: [
        { id: "v-1", sku: "VN001_8", size: "8", color: "Negro", stock: 5 },
        { id: "v-2", sku: "VN001_8.5", size: "8.5", color: "Negro", stock: 2 },
        { id: "v-3", sku: "VN001_9", size: "9", color: "Negro", stock: 0 },
      ],
    }

    it("devuelve available: true y lowStock: false cuando el stock es mayor a 2", async () => {
      vi.spyOn(assistantRepo, "findProductForStockCheck").mockResolvedValueOnce(mockDbProduct as never)

      const result = await checkAssistantStock(
        { product: "vans-knu-skool", size: "8" },
        "https://onestar.com.co"
      )

      expect(result).not.toBeNull()
      expect(result).toEqual({
        product: "Tenis Vans Knu Skool",
        size: "8",
        available: true,
        lowStock: false,
        price: 429000,
        currency: "COP",
        url: "https://onestar.com.co/productos/vans-knu-skool",
      })

      // Nunca devuelve la cantidad exacta de inventario
      expect(result).not.toHaveProperty("stock")
      expect(result).not.toHaveProperty("quantity")
    })

    it("devuelve lowStock: true cuando hay 2 o menos unidades disponibles", async () => {
      vi.spyOn(assistantRepo, "findProductForStockCheck").mockResolvedValueOnce(mockDbProduct as never)

      const result = await checkAssistantStock(
        { product: "VN001", size: "8.5" },
        "https://onestar.com.co"
      )

      expect(result).not.toBeNull()
      expect(result?.available).toBe(true)
      expect(result?.lowStock).toBe(true)
    })

    it("devuelve available: false y sizesAvailable cuando la talla no tiene stock o no existe", async () => {
      vi.spyOn(assistantRepo, "findProductForStockCheck").mockResolvedValueOnce(mockDbProduct as never)

      const result = await checkAssistantStock(
        { product: "Tenis Vans Knu Skool", size: "10" },
        "https://onestar.com.co"
      )

      expect(result).not.toBeNull()
      expect(result?.available).toBe(false)
      expect(result?.lowStock).toBe(false)
      expect(result?.sizesAvailable).toEqual(["8", "8.5"])
    })

    it("sin la talla en este color, ofrece los otros colores que sí la tienen y la foto para WhatsApp", async () => {
      const withFamily = {
        ...mockDbProduct,
        images: [{ url: "https://res.cloudinary.com/demo/image/upload/v1/one-star/productos/negro.jpg" }],
        colorFamily: {
          products: [
            mockDbProduct,
            {
              id: "prod-2", slug: "vans-knu-skool-verde", name: "Tenis Vans Knu Skool Verde", isPublished: true, availableOnline: true,
              images: [], variants: [{ size: "9", color: "Verde", stock: 1 }, { size: "10", color: "Verde", stock: 2 }],
            },
            {
              id: "prod-3", slug: "vans-knu-skool-beige", name: "Tenis Vans Knu Skool Beige", isPublished: false, availableOnline: true,
              images: [], variants: [{ size: "9", color: "Beige", stock: 4 }],
            },
            {
              id: "prod-4", slug: "vans-knu-skool-azul", name: "Tenis Vans Knu Skool Azul", isPublished: true, availableOnline: true,
              images: [], variants: [{ size: "8", color: "Azul", stock: 3 }],
            },
          ],
        },
      }
      vi.spyOn(assistantRepo, "findProductForStockCheck").mockResolvedValueOnce(withFamily as never)

      const result = await checkAssistantStock({ product: "vans-knu-skool", size: "9" }, "https://onestar.com.co")

      expect(result?.available).toBe(false)
      expect(result?.whatsappImageUrl).toBe(
        "https://res.cloudinary.com/demo/image/upload/c_limit,w_1200,h_1200/q_auto:best,f_jpg/v1/one-star/productos/negro.jpg"
      )
      // Sin publicar (beige) ni sin la talla 9 (azul) no se ofrecen
      expect(result?.otherColors).toEqual([
        {
          color: "Verde",
          name: "Tenis Vans Knu Skool Verde",
          sizesAvailable: ["9", "10"],
          url: "https://onestar.com.co/productos/vans-knu-skool-verde",
          imageUrl: "",
          whatsappImageUrl: "",
        },
      ])
    })

    it("retorna null si el producto no existe", async () => {
      vi.spyOn(assistantRepo, "findProductForStockCheck").mockResolvedValueOnce(null)

      const result = await checkAssistantStock(
        { product: "inexistente", size: "8" },
        "https://onestar.com.co"
      )

      expect(result).toBeNull()
    })
  })

  describe("searchAssistantOrders", () => {
    const mockOrder = {
      id: "clorder12345678",
      createdAt: new Date("2026-10-15T12:00:00Z"),
      status: "SHIPPED",
      customerDocument: "1020304050",
      customerPhone: "3001234567",
      carrier: "ENVIA" as const,
      trackingNumber: "0123456789",
      shippingAddress: {
        fullName: "Juan Perez",
        cedula: "1020304050",
        phone: "3001234567",
        address: "Calle 10 # 20-30",
      },
      items: [
        {
          product: { id: "p-1", name: "Tenis Vans Knu Skool Negro", slug: "vans-knu" },
          variant: { id: "v-1", size: "8", color: "Negro", sku: "VN-01" },
        },
      ],
    }

    it("retorna el pedido verificado por cédula y últimos 10 dígitos de waPhone", async () => {
      vi.spyOn(assistantRepo, "findOrdersForAssistant").mockResolvedValueOnce([mockOrder] as never)

      const mockTrackingPort = {
        getTracking: vi.fn().mockResolvedValueOnce({
          state: "En reparto",
          lastEvent: "Salió a reparto",
          city: "Pereira",
          at: "2026-10-20T08:15:00-05:00",
        }),
        buildTrackingUrl: vi.fn().mockReturnValueOnce("https://envia.co/rastreo?guia=0123456789"),
      }
      vi.spyOn(trackingModule, "getShippingTrackingAdapter").mockReturnValue(mockTrackingPort)

      const result = await searchAssistantOrders({
        cedula: "1020304050",
        waPhone: "573001234567", // Con prefijo de país 57
      })

      expect(result).not.toBeNull()
      expect(result?.orders).toHaveLength(1)
      const order = result?.orders[0]

      expect(order?.number).toBe("OS-12345678")
      expect(order?.createdAt).toBe("2026-10-15")
      expect(order?.status).toBe("En camino")
      expect(order?.items).toBe("Tenis Vans Knu Skool Negro, talla 8")
      expect(order?.carrier).toBe("Envía")
      expect(order?.trackingNumber).toBe("0123456789")
      expect(order?.trackingUrl).toBe("https://envia.co/rastreo?guia=0123456789")
      expect(order?.tracking).toEqual({
        state: "En reparto",
        lastEvent: "Salió a reparto",
        city: "Pereira",
        at: "2026-10-20T08:15:00-05:00",
      })
      expect(order?.eta).toBe("3 a 5 días hábiles")

      // NO debe haber datos personales (PII)
      expect(order).not.toHaveProperty("customerName")
      expect(order).not.toHaveProperty("customerEmail")
      expect(order).not.toHaveProperty("customerPhone")
      expect(order).not.toHaveProperty("customerDocument")
      expect(order).not.toHaveProperty("shippingAddress")
    })

    it("verifica por número de pedido cuando el waPhone no coincide con el del pedido", async () => {
      vi.spyOn(assistantRepo, "findOrdersForAssistant").mockResolvedValueOnce([mockOrder] as never)

      const mockTrackingPort = {
        getTracking: vi.fn().mockResolvedValue(null),
        buildTrackingUrl: vi.fn().mockReturnValue("https://envia.co/rastreo?guia=0123456789"),
      }
      vi.spyOn(trackingModule, "getShippingTrackingAdapter").mockReturnValue(mockTrackingPort)

      // Teléfono de WhatsApp distinto pero envía el número de pedido exacto
      const result = await searchAssistantOrders({
        cedula: "1020304050",
        waPhone: "573119999999",
        number: "OS-12345678",
      })

      expect(result).not.toBeNull()
      expect(result?.orders).toHaveLength(1)
      expect(result?.orders[0].number).toBe("OS-12345678")
    })

    it("retorna null si la cédula no coincide", async () => {
      vi.spyOn(assistantRepo, "findOrdersForAssistant").mockResolvedValueOnce([])

      const result = await searchAssistantOrders({
        cedula: "999999999",
        waPhone: "573001234567",
      })

      expect(result).toBeNull()
    })

    it("retorna null si el waPhone no coincide y no se suministra el número correcto", async () => {
      vi.spyOn(assistantRepo, "findOrdersForAssistant").mockResolvedValueOnce([mockOrder] as never)

      const result = await searchAssistantOrders({
        cedula: "1020304050",
        waPhone: "573119999999", // Teléfono no coincide
        number: "OS-DISTINTO",
      })

      expect(result).toBeNull()
    })

    it("devuelve tracking: null sin romper el endpoint si la transportadora falla", async () => {
      vi.spyOn(assistantRepo, "findOrdersForAssistant").mockResolvedValueOnce([mockOrder] as never)

      const mockTrackingPort = {
        getTracking: vi.fn().mockResolvedValueOnce(null), // Falla o sin credenciales
        buildTrackingUrl: vi.fn().mockReturnValueOnce("https://envia.co/rastreo?guia=0123456789"),
      }
      vi.spyOn(trackingModule, "getShippingTrackingAdapter").mockReturnValue(mockTrackingPort)

      const result = await searchAssistantOrders({
        cedula: "1020304050",
        waPhone: "573001234567",
      })

      expect(result).not.toBeNull()
      expect(result?.orders[0].tracking).toBeNull()
      expect(result?.orders[0].carrier).toBe("Envía")
      expect(result?.orders[0].trackingUrl).toBe("https://envia.co/rastreo?guia=0123456789")
    })
  })

  describe("createAssistantCheckoutLink y resolvePublishedVariantForCheckout", () => {
    it("genera enlace de checkout personalizado /r/<code>?checkout=<variantId>&qty=1 con precio vigente", async () => {
      vi.spyOn(assistantRepo, "findProductForStockCheck").mockResolvedValueOnce({
        id: "prod-cv",
        slug: "converse-vino",
        name: "Tenis Converse Vino",
        basePrice: 439000,
        isOnSale: true,
        salePrice: 395100,
        isPublished: true,
        variants: [{ id: "var_cv_5", sku: "CV_5", size: "5", color: "Vino", stock: 3 }],
      } as never)
      vi.spyOn(leadService, "createShortLink").mockResolvedValueOnce({
        url: "https://tiendaonestar.com/r/abc99999",
        code: "abc99999",
        leadId: "lead_1",
      })

      const res = await createAssistantCheckoutLink(
        { waPhone: "573001112233", product: "converse-vino", size: "5", quantity: 1 },
        "https://tiendaonestar.com"
      )

      expect(res).toEqual({
        available: true,
        url: "https://tiendaonestar.com/r/abc99999?checkout=var_cv_5&qty=1",
        code: "abc99999",
        product: "Tenis Converse Vino",
        size: "5",
        color: "Vino",
        quantity: 1,
        unitPrice: 395100,
        total: 395100,
        currency: "COP",
      })
    })

    it("devuelve available: false y sizesAvailable si la talla pedida no tiene stock", async () => {
      vi.spyOn(assistantRepo, "findProductForStockCheck").mockResolvedValueOnce({
        id: "prod-cv",
        slug: "converse-vino",
        name: "Tenis Converse Vino",
        basePrice: 439000,
        isOnSale: false,
        salePrice: null,
        isPublished: true,
        variants: [
          { id: "var_cv_5", sku: "CV_5", size: "5", color: "Vino", stock: 0 },
          { id: "var_cv_6", sku: "CV_6", size: "6", color: "Vino", stock: 2 },
        ],
      } as never)

      const res = await createAssistantCheckoutLink(
        { waPhone: "573001112233", product: "converse-vino", size: "5", quantity: 1 },
        "https://tiendaonestar.com"
      )

      expect(res).toEqual({
        available: false,
        product: "Tenis Converse Vino",
        size: "5",
        sizesAvailable: ["6"],
        productUrl: "https://tiendaonestar.com/productos/converse-vino",
      })
    })

    it("resolvePublishedVariantForCheckout calcula precio real desde BD y acota cantidad al stock", async () => {
      vi.spyOn(assistantRepo, "findPublishedVariantForCheckout").mockResolvedValueOnce({
        id: "var_cv_5",
        sku: "CV_5",
        size: "5",
        color: "Vino",
        stock: 2,
        product: {
          id: "prod-cv",
          slug: "converse-vino",
          name: "Tenis Converse Vino",
          basePrice: 439000,
          isOnSale: true,
          salePrice: 395100,
          brandRef: { name: "Converse" },
          images: [{ url: "https://img.test/vino.jpg", color: "Vino" }],
        },
      } as never)

      const res = await resolvePublishedVariantForCheckout("var_cv_5", 4)
      expect(res).toEqual({
        ok: true,
        item: {
          id: "var_cv_5",
          productId: "prod-cv",
          slug: "converse-vino",
          name: "Tenis Converse Vino",
          brand: "Converse",
          imageUrl: "https://img.test/vino.jpg",
          size: "5",
          color: "Vino",
          price: 395100,
          originalPrice: 439000,
          quantity: 2,
          sku: "CV_5",
          maxQuantity: 2,
        },
      })
    })
  })
})
