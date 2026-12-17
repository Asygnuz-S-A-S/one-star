import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const m = vi.hoisted(() => ({
  variant: { findMany: vi.fn(), update: vi.fn() },
  orderItem: { groupBy: vi.fn() },
  inventoryLevel: { deleteMany: vi.fn(), create: vi.fn() },
  $transaction: vi.fn(),
}))

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    variant: m.variant,
    orderItem: m.orderItem,
    inventoryLevel: m.inventoryLevel,
    $transaction: m.$transaction,
  },
}))

import { applyVariantStocks, findVariantsForStockSync, getPaidQuantitiesSince } from "../stock-sync.repository"

beforeEach(() => {
  vi.clearAllMocks()
  m.variant.update.mockImplementation((args: unknown) => args)
  m.$transaction.mockImplementation(async (operations: unknown[]) => operations)
})

describe("stock-sync.repository", () => {
  it("lee id, SKU y stock de todas las tallas", async () => {
    m.variant.findMany.mockResolvedValue([{ id: "v1", sku: "A_38", stock: 2 }])
    await expect(findVariantsForStockSync()).resolves.toEqual([{ id: "v1", sku: "A_38", stock: 2 }])
    expect(m.variant.findMany).toHaveBeenCalledWith({ select: { id: true, sku: true, stock: true } })
  })

  it("suma las unidades pagadas desde la fecha indicada, por variante", async () => {
    const since = new Date("2026-12-15T15:00:00.000Z")
    m.orderItem.groupBy.mockResolvedValue([
      { variantId: "v1", _sum: { quantity: 3 } },
      { variantId: "v2", _sum: { quantity: null } },
      { variantId: null, _sum: { quantity: 9 } },
    ])

    const result = await getPaidQuantitiesSince(since)

    expect(result).toEqual(
      new Map([
        ["v1", 3],
        ["v2", 0],
      ])
    )
    expect(m.orderItem.groupBy).toHaveBeenCalledWith({
      by: ["variantId"],
      where: {
        variantId: { not: null },
        order: { paymentStatus: "APPROVED", paidAt: { gte: since } },
      },
      _sum: { quantity: true },
    })
  })

  it("escribe el stock vendible y la bodega web, en tandas de 100 tallas", async () => {
    const updates = Array.from({ length: 250 }, (_, i) => ({ variantId: `v${i}`, stock: i, warehouseStock: i + 1 }))

    await expect(applyVariantStocks(updates)).resolves.toBe(250)

    expect(m.$transaction).toHaveBeenCalledTimes(3)
    expect(m.$transaction.mock.calls[0][0]).toHaveLength(300)
    expect(m.variant.update).toHaveBeenCalledTimes(250)
    expect(m.variant.update).toHaveBeenNthCalledWith(1, {
      where: { id: "v0" },
      data: { stock: 0 },
      select: { id: true },
    })
    // Reemplaza solo la fila de la bodega web (tienda nula), nunca las de tiendas físicas.
    expect(m.inventoryLevel.deleteMany).toHaveBeenNthCalledWith(1, {
      where: { variantId: "v0", storeLocationId: null },
    })
    expect(m.inventoryLevel.create).toHaveBeenNthCalledWith(1, {
      data: { variantId: "v0", storeLocationId: null, stock: 1 },
      select: { id: true },
    })
  })

  it("no abre transacciones si no hay cambios", async () => {
    await expect(applyVariantStocks([])).resolves.toBe(0)
    expect(m.$transaction).not.toHaveBeenCalled()
  })
})
