import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const repo = vi.hoisted(() => ({
  findActivePhysicalStoreIds: vi.fn(),
  findPublishedVariantIds: vi.fn(),
  setStoreInventory: vi.fn(),
  copyWebStockToStores: vi.fn(),
}))
vi.mock("@/server/repositories/store-inventory.repository", () => repo)

import { setPhysicalStoreStock } from "../store-inventory.service"

beforeEach(() => {
  vi.clearAllMocks()
  repo.findActivePhysicalStoreIds.mockResolvedValue(["s1", "s2", "s3"])
  repo.findPublishedVariantIds.mockResolvedValue(["v1", "v2"])
  repo.setStoreInventory.mockResolvedValue({ updated: 2, created: 4 })
  repo.copyWebStockToStores.mockResolvedValue({ updated: 1, created: 5 })
})

describe("setPhysicalStoreStock", () => {
  it("fija la cantidad en todas las tiendas físicas para todos los productos publicados sin tarjetas de regalo", async () => {
    await expect(setPhysicalStoreStock({ cantidad: 3 })).resolves.toEqual({
      cantidad: 3, tiendas: 3, variantes: 2, actualizadas: 2, creadas: 4,
    })
    expect(repo.findPublishedVariantIds).toHaveBeenCalledWith({ productIds: undefined, excludeCategorySlug: "tarjetas-regalo" })
    expect(repo.setStoreInventory).toHaveBeenCalledWith(["v1", "v2"], ["s1", "s2", "s3"], 3)
  })

  it("rechaza cantidades inválidas", async () => {
    await expect(setPhysicalStoreStock({ cantidad: -1 })).rejects.toThrow()
    await expect(setPhysicalStoreStock({ cantidad: 2.5 })).rejects.toThrow()
    await expect(setPhysicalStoreStock({ cantidad: 1000 })).rejects.toThrow()
    expect(repo.setStoreInventory).not.toHaveBeenCalled()
  })

  it("falla si no hay tiendas físicas activas", async () => {
    repo.findActivePhysicalStoreIds.mockResolvedValue([])
    await expect(setPhysicalStoreStock({ cantidad: 3 })).rejects.toThrow(/tiendas físicas/)
  })

  it("falla si alguna tienda indicada no es una tienda física activa", async () => {
    repo.findActivePhysicalStoreIds.mockResolvedValue(["s1"])
    await expect(setPhysicalStoreStock({ cantidad: 3, tiendaIds: ["s1", "web"] })).rejects.toThrow(/bodega web/)
    expect(repo.setStoreInventory).not.toHaveBeenCalled()
  })

  it("falla si no hay variantes publicadas", async () => {
    repo.findPublishedVariantIds.mockResolvedValue([])
    await expect(setPhysicalStoreStock({ cantidad: 3, productoIds: ["p1"] })).rejects.toThrow(/variantes/)
  })

  it("copia el stock web de cada talla a las tiendas, incluyendo productos no publicados", async () => {
    await expect(setPhysicalStoreStock({ copiarStockWeb: true })).resolves.toEqual({
      cantidad: "stock web", tiendas: 3, variantes: 2, actualizadas: 1, creadas: 5,
    })
    expect(repo.findPublishedVariantIds).toHaveBeenCalledWith({
      productIds: undefined, excludeCategorySlug: "tarjetas-regalo", includeUnpublished: true,
    })
    expect(repo.copyWebStockToStores).toHaveBeenCalledWith(["v1", "v2"], ["s1", "s2", "s3"])
    expect(repo.setStoreInventory).not.toHaveBeenCalled()
  })

  it("exige exactamente un modo: cantidad o copiarStockWeb", async () => {
    await expect(setPhysicalStoreStock({})).rejects.toThrow()
    await expect(setPhysicalStoreStock({ cantidad: 2, copiarStockWeb: true })).rejects.toThrow()
    await expect(setPhysicalStoreStock({ copiarStockWeb: false })).rejects.toThrow()
    expect(repo.copyWebStockToStores).not.toHaveBeenCalled()
    expect(repo.setStoreInventory).not.toHaveBeenCalled()
  })
})
