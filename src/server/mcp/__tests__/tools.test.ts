import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("@/server/auth/require-admin", () => ({ requireAdmin: vi.fn(async () => ({ user: { id: "adm_1" } })) }))
vi.mock("@/app/admin/productos/actions")
vi.mock("@/app/admin/marcas/actions")
vi.mock("@/app/admin/contenido/actions")
vi.mock("@/server/actions/category.actions")
vi.mock("@/server/actions/product-color.actions")
vi.mock("@/server/actions/banner.actions")
vi.mock("@/server/actions/top-banner.actions")
vi.mock("@/server/actions/media-asset.actions")
vi.mock("@/server/actions/store-settings.actions")
vi.mock("@/server/actions/navigation.actions")
vi.mock("@/server/actions/store.actions")
vi.mock("@/server/actions/landing.actions")
vi.mock("@/server/services/product.service")
vi.mock("@/server/services/category.service")
vi.mock("@/server/services/brand.service")
vi.mock("@/server/services/product-color.service")
vi.mock("@/server/services/store.service")
vi.mock("@/server/services/store-settings.service")
vi.mock("@/server/services/site-content.service")
vi.mock("@/server/services/navigation.service")
vi.mock("@/server/services/banner.service")
vi.mock("@/server/services/top-banner.service")
vi.mock("@/server/services/landing-section.service")
vi.mock("@/server/services/media-asset.service")
vi.mock("@/server/services/store-inventory.service")
vi.mock("@/server/services/brand-discount.service")
vi.mock("@/server/services/product-photos.service")
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("@/server/storage/storage.container")
vi.mock("@/server/validators/landing-section.validator", async () => {
  const { z } = await import("zod")
  return { LandingSectionTypeSchema: z.enum(["HERO", "CATEGORY_GRID"]), LandingPageSchema: z.string() }
})

import { MCP_TOOLS } from "../tools"
import { createBanner, toggleBannerActive } from "@/server/actions/banner.actions"
import { createLandingSectionAction, toggleLandingSectionActiveAction, updateLandingSectionConfigAction, publishLandingPageAction } from "@/server/actions/landing.actions"
import { updateStoreInfoAction } from "@/server/actions/store-settings.actions"
import { updateSiteContentAction, updateStorefrontLabelsAction } from "@/app/admin/contenido/actions"
import { createNavigationItemAction, updateNavigationPositionsAction } from "@/server/actions/navigation.actions"
import { updateStoreAction } from "@/server/actions/store.actions"
import { getStoreSettings } from "@/server/services/store-settings.service"
import { getSiteContentForAdmin, getStorefrontSettings } from "@/server/services/site-content.service"
import { getStoreLocations } from "@/server/services/store.service"
import { getStorageAdapter } from "@/server/storage/storage.container"
import { setPhysicalStoreStock } from "@/server/services/store-inventory.service"
import { setBrandDiscount } from "@/server/services/brand-discount.service"
import {
  addProductPhotosByReference,
  lookupProductsByReference,
  removeProductPhotosByReference,
  reorderProductPhotosByReference,
} from "@/server/services/product-photos.service"
import { requireAdmin } from "@/server/auth/require-admin"

const byName = (name: string) => {
  const found = MCP_TOOLS.find((t) => t.name === name)
  if (!found) throw new Error(`falta ${name}`)
  return async (args: unknown) => found.run(found.input.parse(args) as never)
}

describe("herramientas MCP (solo Super Admin, sin edición de productos/stock)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("es una lista blanca solo Super Admin, sin datos de clientes ni edición de productos/stock", () => {
    const forbidden = /pedido|\border|cliente|customer|lead|pqrs|newsletter|usuario|cupon|regalo|borrar|eliminar|delete|editar_producto|publicar_productos/i
    for (const t of MCP_TOOLS) {
      expect(t.name).not.toMatch(forbidden)
      expect(t.area).toBe("superadmin")
    }
    expect(new Set(MCP_TOOLS.map((t) => t.name)).size).toBe(MCP_TOOLS.length)
    expect(MCP_TOOLS.find((t) => t.name === "buscar_productos")?.readOnly).toBe(true)
    expect(MCP_TOOLS.find((t) => t.name === "ver_producto")?.readOnly).toBe(true)
  })

  it("publicar y guardar borrador son pasos separados", () => {
    const tool = (name: string) => MCP_TOOLS.find((t) => t.name === name)!
    expect(tool("guardar_borrador_seccion")).toMatchObject({ live: false, area: "superadmin" })
    expect(tool("publicar_pagina")).toMatchObject({ live: true, area: "superadmin" })
    expect(tool("ver_pagina").area).toBe("superadmin")
  })

  it("los banners nuevos nacen inactivos y activar_banner llega al estado pedido", async () => {
    vi.mocked(createBanner).mockResolvedValue({ success: true })
    vi.mocked(toggleBannerActive).mockResolvedValue({ success: true })
    await byName("guardar_banner")({ campos: { title: "Black Friday", imageUrl: "https://res.cloudinary.com/x/bf.jpg" } })
    expect(vi.mocked(createBanner).mock.calls[0][0].get("isActive")).toBe("false")
    await byName("activar_banner")({ id: "bn1", activo: true })
    expect(toggleBannerActive).toHaveBeenCalledWith("bn1", false)
  })

  it("crear_seccion la deja inactiva y guardar borrador no publica", async () => {
    vi.mocked(createLandingSectionAction).mockResolvedValue({ success: true, newSection: { id: "sec1" } } as never)
    vi.mocked(toggleLandingSectionActiveAction).mockResolvedValue({ success: true })
    vi.mocked(updateLandingSectionConfigAction).mockResolvedValue({ success: true })
    await byName("crear_seccion")({ type: "HERO" })
    expect(createLandingSectionAction).toHaveBeenCalledWith("HERO", "home")
    expect(toggleLandingSectionActiveAction).toHaveBeenCalledWith("sec1", false)
    await byName("guardar_borrador_seccion")({ id: "sec1", config: { title: "Hola" } })
    expect(updateLandingSectionConfigAction).toHaveBeenCalledWith("sec1", { title: "Hola" })
    expect(publishLandingPageAction).not.toHaveBeenCalled()
  })

  it("subir_imagen solo acepta https con extensión de imagen o video y la sube a Cloudinary", async () => {
    const uploadImage = vi.fn(async () => ({ url: "https://res.cloudinary.com/x/up.jpg", publicId: "one-star/productos/up" }))
    vi.mocked(getStorageAdapter).mockReturnValue({ uploadImage } as never)
    const upload = byName("subir_imagen")
    await expect(upload({ url: "http://ejemplo.com/a.jpg" })).rejects.toThrow()
    await expect(upload({ url: "https://169.254.169.254/latest/meta-data" })).rejects.toThrow()
    await upload({ url: "https://ejemplo.com/fotos/tenis.webp" })
    expect(uploadImage).toHaveBeenCalledWith("https://ejemplo.com/fotos/tenis.webp", { folder: "one-star/productos" })
  })

  it("ver_configuracion oculta secretos/píxel y editar_configuracion conserva campos no enviados", async () => {
    vi.mocked(getStoreSettings).mockResolvedValue({
      storeName: "One Star",
      contactEmail: "hola@onestar.com",
      whatsapp: "+573137620554",
      metaPixelId: "123",
      metaPixelEnabled: true,
      metaTestEventCode: "TEST",
      hasMetaAccessToken: true,
      metaAccessTokenHint: "9876",
      catalogSource: "ARCHIVO",
      freeShippingThreshold: 299900,
      standardShippingCost: 14900,
      expressShippingCost: 25000,
      legalName: "One Star SAS",
      taxId: "900",
      legalAddress: "Cra 1",
      contactPhone: "313",
      hideImagelessProducts: true,
      hideEmptySale: false,
      newArrivalDays: 30,
      chatEnabled: true,
      chatWelcome: "Hola",
      giftCardMinAmount: 50000,
      giftCardMaxAmount: 500000,
      giftCardValidityMonths: 12,
      clubHeadline: "Club",
      clubIntro: "Intro",
      clubBenefits: "",
      clubWelcomeSubject: "",
      clubWelcomeBody: "",
      footerLinks: "",
      bottomNav: "",
      deliveryMinDays: 3,
      deliveryMaxDays: 5,
      expressDeliveryMinDays: 1,
      expressDeliveryMaxDays: 2,
      pickupReadyMinDays: 1,
      pickupReadyMaxDays: 2,
      legalCity: "Manizales",
      commercialRegistry: null,
      dataProtectionEmail: null,
      termsDocumentUrl: null,
      privacyDocumentUrl: null,
      returnsDocumentUrl: null,
      giftCardAmounts: "100000,200000",
      groupColorsInCatalog: true,
    })
    vi.mocked(updateStoreInfoAction).mockResolvedValue({ success: true })

    const view = (await byName("ver_configuracion")({})) as Record<string, unknown>
    expect(view.storeName).toBe("One Star")
    expect(view).not.toHaveProperty("metaAccessTokenHint")
    expect(view).not.toHaveProperty("hasMetaAccessToken")

    await byName("editar_configuracion")({ cambios: { standardShippingCost: 15900 } })
    const fd = vi.mocked(updateStoreInfoAction).mock.calls[0][0]
    expect(fd.get("standardShippingCost")).toBe("15900")
    expect(fd.get("freeShippingThreshold")).toBe("299900")
    expect(fd.get("whatsapp")).toBe("+573137620554")
    expect(fd.get("chatEnabled")).toBe("on")
  })

  it("editar_contenido_global, guardar_menu y guardar_tienda delegan a las acciones de Super Admin", async () => {
    vi.mocked(getSiteContentForAdmin).mockResolvedValue({
      id: "default",
      highlights: ["Envío rápido"],
      faqs: [{ q: "¿Cambios?", a: "30 días" }],
      promises: [],
      returnWindowDays: 30,
    })
    vi.mocked(getStorefrontSettings).mockResolvedValue({
      addToCartLabel: "Agregar",
      buyNowLabel: "Comprar",
      storeStockText: "Disponible",
      autoPublishReviews: false,
    })
    vi.mocked(updateSiteContentAction).mockResolvedValue({ success: true })
    vi.mocked(updateStorefrontLabelsAction).mockResolvedValue({ success: true })
    await byName("editar_contenido_global")({ returnWindowDays: 15, addToCartLabel: "Añadir al carrito" })
    expect(updateSiteContentAction).toHaveBeenCalled()
    expect(updateStorefrontLabelsAction).toHaveBeenCalled()

    vi.mocked(createNavigationItemAction).mockResolvedValue({ success: true } as never)
    vi.mocked(updateNavigationPositionsAction).mockResolvedValue({ success: true })
    await byName("guardar_menu")({ label: "Black Week", href: "/productos?oferta=1", isSale: true })
    expect(createNavigationItemAction).toHaveBeenCalledWith("Black Week", "/productos?oferta=1", true)
    await byName("guardar_menu")({ orden: [{ id: "n1", position: 0 }] })
    expect(updateNavigationPositionsAction).toHaveBeenCalledWith([{ id: "n1", position: 0 }])

    vi.mocked(getStoreLocations).mockResolvedValue([
      { id: "st1", name: "Centro", address: "Cra 23", city: "Manizales", department: "Caldas", phone: "111", schedule: "9-7", googleMapsUrl: null, latitude: null, longitude: null, isActive: true, photos: [], erpId: "erp-1" } as never,
    ])
    vi.mocked(updateStoreAction).mockResolvedValue({ success: true })
    await byName("guardar_tienda")({ id: "st1", campos: { schedule: "L-S 9am a 8pm" } })
    expect(updateStoreAction).toHaveBeenCalledWith(
      "st1",
      expect.objectContaining({ name: "Centro", schedule: "L-S 9am a 8pm", erpId: "erp-1" })
    )
  })

  it("fijar_stock_tiendas exige Super Admin y solo toca el stock de tiendas físicas", async () => {
    const def = MCP_TOOLS.find((t) => t.name === "fijar_stock_tiendas")
    expect(def).toMatchObject({ area: "superadmin", readOnly: false, live: true })
    expect(def?.description).toMatch(/NUNCA el stock web/)
    vi.mocked(setPhysicalStoreStock).mockResolvedValue({ cantidad: 3, tiendas: 3, variantes: 10, actualizadas: 0, creadas: 30 })

    await expect(byName("fijar_stock_tiendas")({ cantidad: 3 })).resolves.toMatchObject({ success: true, tiendas: 3, creadas: 30 })
    expect(requireAdmin).toHaveBeenCalledWith("superadmin")
    expect(setPhysicalStoreStock).toHaveBeenCalledWith({ cantidad: 3 })
    await expect(byName("fijar_stock_tiendas")({ cantidad: -2 })).rejects.toThrow()
  })

  it("agregar_fotos_producto exige Super Admin, sale en vivo y solo acepta fotos de la biblioteca", async () => {
    const def = MCP_TOOLS.find((t) => t.name === "agregar_fotos_producto")
    expect(def).toMatchObject({ area: "superadmin", readOnly: false, live: true })
    expect(def?.description).toMatch(/Nunca borra fotos/)
    vi.mocked(addProductPhotosByReference).mockResolvedValue({
      referencia: "VN000D3HY28", id: "p1", nombre: "Vans", slug: "VN000D3HY28",
      fotosAgregadas: 2, fotosRepetidas: 0, totalFotos: 2, stockWeb: 14, publicado: true, color: "NEGRO", estado: "Publicado.",
    })
    const foto = "https://res.cloudinary.com/x/image/upload/v1/a.png"

    await expect(byName("agregar_fotos_producto")({ referencia: "VN000D3HY28", fotos: [foto] })).resolves.toMatchObject({
      success: true, publicado: true,
    })
    expect(requireAdmin).toHaveBeenCalledWith("superadmin")
    expect(addProductPhotosByReference).toHaveBeenCalledWith({ referencia: "VN000D3HY28", fotos: [foto], publicar: true })
    await expect(byName("agregar_fotos_producto")({ referencia: "VN000D3HY28", fotos: ["https://evil.com/a.png"] })).rejects.toThrow()
    await expect(byName("agregar_fotos_producto")({ referencia: "VN000D3HY28", fotos: [] })).rejects.toThrow()
  })

  it("ordenar_fotos_producto exige Super Admin, sale en vivo y valida las URLs", async () => {
    const def = MCP_TOOLS.find((t) => t.name === "ordenar_fotos_producto")
    expect(def).toMatchObject({ area: "superadmin", readOnly: false, live: true })
    expect(def?.description).toMatch(/foto principal/)
    const foto = "https://res.cloudinary.com/x/image/upload/v1/a.png"
    vi.mocked(reorderProductPhotosByReference).mockResolvedValue({ referencia: "VN000D3HY28", slug: "VN000D3HY28", fotos: [foto] })

    await expect(byName("ordenar_fotos_producto")({ referencia: "VN000D3HY28", fotos: [foto] })).resolves.toEqual({
      success: true, referencia: "VN000D3HY28", slug: "VN000D3HY28", fotos: [foto],
    })
    expect(requireAdmin).toHaveBeenCalledWith("superadmin")
    expect(reorderProductPhotosByReference).toHaveBeenCalledWith({ referencia: "VN000D3HY28", fotos: [foto] })
    await expect(byName("ordenar_fotos_producto")({ referencia: "VN000D3HY28", fotos: [] })).rejects.toThrow()
    await expect(byName("ordenar_fotos_producto")({ referencia: "VN000D3HY28", fotos: ["http://x.com/a.png"] })).rejects.toThrow()
    await expect(byName("ordenar_fotos_producto")({ referencia: "VN 000", fotos: [foto] })).rejects.toThrow()
  })

  it("quitar_fotos_producto exige Super Admin, sale en vivo y valida las URLs", async () => {
    const def = MCP_TOOLS.find((t) => t.name === "quitar_fotos_producto")
    expect(def).toMatchObject({ area: "superadmin", readOnly: false, live: true })
    expect(def?.description).toMatch(/sigue en la biblioteca/)
    const foto = "https://otra-tienda.com/fotos/a.jpg"
    vi.mocked(removeProductPhotosByReference).mockResolvedValue({
      referencia: "VN000D3HY28", slug: "VN000D3HY28", quitadas: 1, fotos: [],
    })

    await expect(byName("quitar_fotos_producto")({ referencia: "VN000D3HY28", fotos: [foto] })).resolves.toMatchObject({
      success: true, quitadas: 1,
    })
    expect(requireAdmin).toHaveBeenCalledWith("superadmin")
    expect(removeProductPhotosByReference).toHaveBeenCalledWith({ referencia: "VN000D3HY28", fotos: [foto] })
    await expect(byName("quitar_fotos_producto")({ referencia: "VN000D3HY28", fotos: ["no-es-url"] })).rejects.toThrow()
    await expect(
      byName("quitar_fotos_producto")({ referencia: "VN000D3HY28", fotos: Array.from({ length: 31 }, () => foto) })
    ).rejects.toThrow()
  })

  it("agregar_fotos_producto acepta un color opcional", async () => {
    vi.mocked(addProductPhotosByReference).mockResolvedValue({
      referencia: "X1", id: "p1", nombre: "X", slug: "X1",
      fotosAgregadas: 1, fotosRepetidas: 0, totalFotos: 1, stockWeb: 1, publicado: true, color: "Beige", estado: "Publicado.",
    })
    const foto = "https://res.cloudinary.com/x/image/upload/v1/a.png"
    await byName("agregar_fotos_producto")({ referencia: "X1", fotos: [foto], color: " Beige " })
    expect(addProductPhotosByReference).toHaveBeenCalledWith({ referencia: "X1", fotos: [foto], publicar: true, color: "Beige" })
  })

  it("buscar_por_referencia es de solo lectura", async () => {
    const def = MCP_TOOLS.find((t) => t.name === "buscar_por_referencia")
    expect(def).toMatchObject({ area: "superadmin", readOnly: true, live: false })
    vi.mocked(lookupProductsByReference).mockResolvedValue([{ referencia: "X1", encontrado: false }])
    await expect(byName("buscar_por_referencia")({ referencias: ["X1"] })).resolves.toEqual([{ referencia: "X1", encontrado: false }])
  })

  it("fijar_descuento_marca exige Super Admin y valida el porcentaje", async () => {
    const def = MCP_TOOLS.find((t) => t.name === "fijar_descuento_marca")
    expect(def).toMatchObject({ area: "superadmin", readOnly: false, live: true })
    vi.mocked(setBrandDiscount).mockResolvedValue({
      porcentaje: 15, marcas: 4, productos: 72, actualizados: 72, ejemplo: { precio: 476100, oferta: 404700 },
    })

    await expect(byName("fijar_descuento_marca")({ porcentaje: 15, marcaIds: ["vans"] })).resolves.toMatchObject({
      success: true, porcentaje: 15, actualizados: 72,
    })
    expect(requireAdmin).toHaveBeenCalledWith("superadmin")
    expect(setBrandDiscount).toHaveBeenCalledWith({ porcentaje: 15, marcaIds: ["vans"], respetarMayorDescuento: true })
    await expect(byName("fijar_descuento_marca")({ porcentaje: 150, marcaIds: ["vans"] })).rejects.toThrow()
    await expect(byName("fijar_descuento_marca")({ porcentaje: 15, marcaIds: [] })).rejects.toThrow()
  })
})
