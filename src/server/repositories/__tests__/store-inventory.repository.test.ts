import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const { storeFindMany, variantFindMany, updateMany, createMany, transaction } = vi.hoisted(() => {
  const updateMany = vi.fn()
  const createMany = vi.fn()
  return {
    storeFindMany: vi.fn(),
    variantFindMany: vi.fn(),
    updateMany,
    createMany,
    transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn({ inventoryLevel: { updateMany, createMany } })),
  }
})

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    storeLocation: { findMany: storeFindMany },
    variant: { findMany: variantFindMany },
    $transaction: transaction,
  },
}))

import {
  copyWebStockToStores,
  findActivePhysicalStoreIds,
  findPublishedVariantIds,
  setStoreInventory,
} from "../store-inventory.repository"

beforeEach(() => vi.clearAllMocks())

describe("findActivePhysicalStoreIds", () => {
  it("solo busca tiendas activas que no son la bodega web", async () => {
    storeFindMany.mockResolvedValue([{ id: "s1" }, { id: "s2" }])
    await expect(findActivePhysicalStoreIds()).resolves.toEqual(["s1", "s2"])
    expect(storeFindMany).toHaveBeenCalledWith({
      where: { isActive: true, isWebWarehouse: false },
      select: { id: true },
    })
  })

  it("filtra por las tiendas indicadas", async () => {
    storeFindMany.mockResolvedValue([{ id: "s1" }])
    await findActivePhysicalStoreIds(["s1"])
    expect(storeFindMany.mock.calls[0][0].where).toEqual({ isActive: true, isWebWarehouse: false, id: { in: ["s1"] } })
  })
})

describe("findPublishedVariantIds", () => {
  it("toma variantes de productos publicados y excluye la categoría indicada", async () => {
    variantFindMany.mockResolvedValue([{ id: "v1" }])
    await expect(findPublishedVariantIds({ excludeCategorySlug: "tarjetas-regalo" })).resolves.toEqual(["v1"])
    expect(variantFindMany.mock.calls[0][0].where).toEqual({
      product: { isPublished: true, NOT: { category: { is: { slug: "tarjetas-regalo" } } } },
    })
  })

  it("con includeUnpublished no filtra por publicado", async () => {
    variantFindMany.mockResolvedValue([])
    await findPublishedVariantIds({ includeUnpublished: true })
    expect(variantFindMany.mock.calls[0][0].where).toEqual({ product: {} })
  })

  it("filtra por productos indicados", async () => {
    variantFindMany.mockResolvedValue([])
    await findPublishedVariantIds({ productIds: ["p1"] })
    expect(variantFindMany.mock.calls[0][0].where).toEqual({ product: { isPublished: true, id: { in: ["p1"] } } })
  })
})

describe("setStoreInventory", () => {
  it("actualiza las existentes y crea las faltantes solo en tiendas, nunca en la bodega web", async () => {
    updateMany.mockResolvedValue({ count: 1 })
    createMany.mockResolvedValue({ count: 3 })
    await expect(setStoreInventory(["v1", "v2"], ["s1", "s2"], 3)).resolves.toEqual({ updated: 1, created: 3 })

    expect(updateMany).toHaveBeenCalledWith({
      where: { variantId: { in: ["v1", "v2"] }, storeLocationId: { in: ["s1", "s2"] } },
      data: { stock: 3 },
    })
    const { data, skipDuplicates } = createMany.mock.calls[0][0]
    expect(skipDuplicates).toBe(true)
    expect(data).toHaveLength(4)
    expect(data.every((row: { storeLocationId: string | null; stock: number }) => row.storeLocationId && row.stock === 3)).toBe(true)
  })

  it("procesa en lotes cuando hay muchas variantes", async () => {
    updateMany.mockResolvedValue({ count: 0 })
    createMany.mockResolvedValue({ count: 0 })
    const many = Array.from({ length: 1200 }, (_, i) => `v${i}`)
    await setStoreInventory(many, ["s1"], 3)
    expect(transaction).toHaveBeenCalledTimes(3)
  })

  it("no hace nada sin variantes o sin tiendas", async () => {
    await expect(setStoreInventory([], ["s1"], 3)).resolves.toEqual({ updated: 0, created: 0 })
    await expect(setStoreInventory(["v1"], [], 3)).resolves.toEqual({ updated: 0, created: 0 })
    expect(transaction).not.toHaveBeenCalled()
  })
})

describe("copyWebStockToStores", () => {
  it("copia a cada tienda el stock de cada variante, agrupando por cantidad", async () => {
    variantFindMany.mockResolvedValue([
      { id: "v1", stock: 2 },
      { id: "v2", stock: 0 },
      { id: "v3", stock: 2 },
      { id: "v4", stock: -1 },
    ])
    updateMany.mockResolvedValue({ count: 1 })
    createMany.mockResolvedValue({ count: 2 })

    await expect(copyWebStockToStores(["v1", "v2", "v3", "v4"], ["s1"])).resolves.toEqual({ updated: 2, created: 4 })

    expect(variantFindMany).toHaveBeenCalledWith({
      where: { id: { in: ["v1", "v2", "v3", "v4"] } },
      select: { id: true, stock: true },
    })
    const calls = updateMany.mock.calls.map((c) => c[0])
    expect(calls).toContainEqual({ where: { variantId: { in: ["v1", "v3"] }, storeLocationId: { in: ["s1"] } }, data: { stock: 2 } })
    // El stock negativo se guarda como 0 y nunca se toca la bodega web
    expect(calls).toContainEqual({ where: { variantId: { in: ["v2", "v4"] }, storeLocationId: { in: ["s1"] } }, data: { stock: 0 } })
    for (const [{ data }] of createMany.mock.calls) {
      expect(data.every((row: { storeLocationId: string | null }) => row.storeLocationId === "s1")).toBe(true)
    }
  })

  it("no consulta nada si no hay variantes o tiendas", async () => {
    await expect(copyWebStockToStores([], ["s1"])).resolves.toEqual({ updated: 0, created: 0 })
    await expect(copyWebStockToStores(["v1"], [])).resolves.toEqual({ updated: 0, created: 0 })
    expect(variantFindMany).not.toHaveBeenCalled()
  })
})
