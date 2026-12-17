import { describe, expect, it } from "vitest"
import {
  STOCK_SYNC_MIN_ZERO_COUNT,
  STOCK_SYNC_SAMPLE_SIZE,
  isMassZeroDrop,
  mergeStockItems,
  normalizeFileStock,
  planStockSync,
} from "../stock-sync"

const variant = (id: string, sku: string, stock: number) => ({ id, sku, stock })

describe("normalizeFileStock", () => {
  it("deja enteros no negativos", () => {
    expect(normalizeFileStock(3)).toBe(3)
    expect(normalizeFileStock(2.9)).toBe(2)
    expect(normalizeFileStock(-4)).toBe(0)
    expect(normalizeFileStock(Number.NaN)).toBe(0)
  })
})

describe("mergeStockItems", () => {
  it("suma los SKU repetidos (una fila por bodega) y los cuenta", () => {
    const { bySku, duplicatedSkus } = mergeStockItems([
      { sku: " A_38 ", stock: 2 },
      { sku: "A_38", stock: 3 },
      { sku: "B_40", stock: 1 },
      { sku: "   ", stock: 9 },
    ])
    expect(bySku.get("A_38")).toBe(5)
    expect(bySku.get("B_40")).toBe(1)
    expect(bySku.size).toBe(2)
    expect(duplicatedSkus).toBe(1)
  })
})

describe("planStockSync", () => {
  it("actualiza solo las tallas cuyo stock cambia", () => {
    const plan = planStockSync({
      items: [
        { sku: "A_38", stock: 5 },
        { sku: "A_39", stock: 2 },
      ],
      variants: [variant("v1", "A_38", 1), variant("v2", "A_39", 2)],
    })
    expect(plan.updates).toEqual([
      { variantId: "v1", sku: "A_38", stockBefore: 1, stockAfter: 5, warehouseStock: 5 },
    ])
    expect(plan.unchanged).toBe(1)
    expect(plan.matched).toBe(2)
    expect(plan.received).toBe(2)
  })

  it("resta lo apartado, lo vendido por la web hace poco y el colchón, sin bajar de 0", () => {
    const plan = planStockSync({
      items: [
        { sku: "A_38", stock: 5 },
        { sku: "A_39", stock: 1 },
      ],
      variants: [variant("v1", "A_38", 0), variant("v2", "A_39", 4)],
      reserved: new Map([["v1", 1]]),
      recentWebSales: new Map([
        ["v1", 2],
        ["v2", 3],
      ]),
      safetyBuffer: 1,
    })
    const byId = new Map(plan.updates.map((u) => [u.variantId, u.stockAfter]))
    expect(byId.get("v1")).toBe(1) // 5 - 1 - 2 - 1
    expect(byId.get("v2")).toBe(0) // 1 - 3 → 0
    // La bodega web guarda lo vendible más lo apartado.
    expect(plan.updates.find((u) => u.variantId === "v1")?.warehouseStock).toBe(2)
    expect(plan.heldBack).toEqual({ reserved: 1, recentWebSales: 3, buffer: 1 })
    expect(plan.wentToZero).toBe(1)
    expect(plan.backInStock).toBe(1)
  })

  it("no revive una venta web: el archivo aún trae la unidad vendida", () => {
    // La web vendió 1 (stock 3 → 2) y el ERP todavía dice 3.
    const plan = planStockSync({
      items: [{ sku: "A_38", stock: 3 }],
      variants: [variant("v1", "A_38", 2)],
      recentWebSales: new Map([["v1", 1]]),
    })
    expect(plan.updates).toEqual([])
    expect(plan.unchanged).toBe(1)
  })

  it("informa los SKU que no existen en la tienda y no toca lo que no viene", () => {
    const plan = planStockSync({
      items: [
        { sku: "A_38", stock: 1 },
        { sku: "NO-EXISTE", stock: 7 },
      ],
      variants: [variant("v1", "A_38", 1), variant("v2", "B_40", 6), variant("v3", "C_41", 0)],
    })
    expect(plan.notFound).toEqual(["NO-EXISTE"])
    expect(plan.notFoundCount).toBe(1)
    expect(plan.notInFile).toEqual(["B_40"])
    expect(plan.notInFileCount).toBe(1)
    expect(plan.updates).toEqual([])
  })

  it("cruza sin distinguir mayúsculas solo si el SKU es inequívoco", () => {
    const plan = planStockSync({
      items: [
        { sku: "abc-wht_38", stock: 4 },
        { sku: "DUP_40", stock: 9 },
      ],
      variants: [variant("v1", "ABC-WHT_38", 0), variant("v2", "dup_40", 0), variant("v3", "Dup_40", 0)],
    })
    expect(plan.updates).toEqual([
      { variantId: "v1", sku: "ABC-WHT_38", stockBefore: 0, stockAfter: 4, warehouseStock: 4 },
    ])
    expect(plan.notFound).toEqual(["DUP_40"])
  })

  it("suma dos SKU del archivo que caen en la misma talla", () => {
    const plan = planStockSync({
      items: [
        { sku: "A_38", stock: 1 },
        { sku: "a_38", stock: 2 },
      ],
      variants: [variant("v1", "A_38", 0)],
    })
    expect(plan.updates[0].stockAfter).toBe(3)
    expect(plan.matched).toBe(1)
  })

  it("limita las muestras de SKU sin cruzar", () => {
    const items = Array.from({ length: STOCK_SYNC_SAMPLE_SIZE + 20 }, (_, i) => ({ sku: `X${i}`, stock: 1 }))
    const plan = planStockSync({ items, variants: [] })
    expect(plan.notFoundCount).toBe(STOCK_SYNC_SAMPLE_SIZE + 20)
    expect(plan.notFound).toHaveLength(STOCK_SYNC_SAMPLE_SIZE)
  })
})

describe("isMassZeroDrop", () => {
  it("no bloquea caídas pequeñas aunque sean todo el archivo", () => {
    expect(isMassZeroDrop({ wentToZero: STOCK_SYNC_MIN_ZERO_COUNT - 1, matchedWithStockBefore: 24 })).toBe(false)
  })

  it("bloquea cuando más del 30 % de lo que tenía stock queda en 0", () => {
    expect(isMassZeroDrop({ wentToZero: 31, matchedWithStockBefore: 100 })).toBe(true)
    expect(isMassZeroDrop({ wentToZero: 30, matchedWithStockBefore: 100 })).toBe(false)
    expect(isMassZeroDrop({ wentToZero: 30, matchedWithStockBefore: 0 })).toBe(false)
  })
})
