import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const mocks = vi.hoisted(() => ({
  isErpCatalogOwner: vi.fn(),
  getReservedQuantities: vi.fn(),
  rebalanceReservationBacking: vi.fn(),
  findVariantsForStockSync: vi.fn(),
  getPaidQuantitiesSince: vi.fn(),
  applyVariantStocks: vi.fn(),
  findActivePhysicalStoreIds: vi.fn(),
  copyWebStockToStores: vi.fn(),
}))

vi.mock("@/server/services/catalog-source.service", () => ({
  isErpCatalogOwner: mocks.isErpCatalogOwner,
}))
vi.mock("@/server/repositories/order.repository", () => ({
  getReservedQuantities: mocks.getReservedQuantities,
  rebalanceReservationBacking: mocks.rebalanceReservationBacking,
}))
vi.mock("@/server/repositories/stock-sync.repository", () => ({
  findVariantsForStockSync: mocks.findVariantsForStockSync,
  getPaidQuantitiesSince: mocks.getPaidQuantitiesSince,
  applyVariantStocks: mocks.applyVariantStocks,
}))
vi.mock("@/server/repositories/store-inventory.repository", () => ({
  findActivePhysicalStoreIds: mocks.findActivePhysicalStoreIds,
  copyWebStockToStores: mocks.copyWebStockToStores,
}))

import {
  DEFAULT_STOCK_SYNC_MAX_AGE_MINUTES,
  DEFAULT_STOCK_SYNC_WEB_SALES_WINDOW_HOURS,
  getStockSyncSettings,
  syncStockFromFile,
} from "../stock-sync.service"

const NOW = new Date("2026-12-16T15:00:00.000Z")

describe("stock-sync.service", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.unstubAllEnvs()
    mocks.isErpCatalogOwner.mockResolvedValue(false)
    mocks.getReservedQuantities.mockResolvedValue(new Map())
    mocks.getPaidQuantitiesSince.mockResolvedValue(new Map())
    mocks.findVariantsForStockSync.mockResolvedValue([
      { id: "v1", sku: "A_38", stock: 1 },
      { id: "v2", sku: "A_39", stock: 2 },
    ])
    mocks.applyVariantStocks.mockResolvedValue(1)
    mocks.rebalanceReservationBacking.mockResolvedValue(0)
    mocks.findActivePhysicalStoreIds.mockResolvedValue(["t1", "t2"])
    mocks.copyWebStockToStores.mockResolvedValue({ updated: 2, created: 0 })
  })

  describe("getStockSyncSettings", () => {
    it("usa los valores por defecto si no hay variables o son inválidas", () => {
      expect(getStockSyncSettings({} as NodeJS.ProcessEnv)).toEqual({
        maxAgeMinutes: DEFAULT_STOCK_SYNC_MAX_AGE_MINUTES,
        webSalesWindowHours: DEFAULT_STOCK_SYNC_WEB_SALES_WINDOW_HOURS,
        safetyBuffer: 0,
      })
      expect(
        getStockSyncSettings({
          STOCK_SYNC_MAX_AGE_MINUTES: "abc",
          STOCK_SYNC_WEB_SALES_WINDOW_HOURS: "-3",
          STOCK_SYNC_SAFETY_BUFFER: " ",
        } as unknown as NodeJS.ProcessEnv)
      ).toEqual({
        maxAgeMinutes: DEFAULT_STOCK_SYNC_MAX_AGE_MINUTES,
        webSalesWindowHours: DEFAULT_STOCK_SYNC_WEB_SALES_WINDOW_HOURS,
        safetyBuffer: 0,
      })
    })

    it("lee las variables configuradas", () => {
      expect(
        getStockSyncSettings({
          STOCK_SYNC_MAX_AGE_MINUTES: "45",
          STOCK_SYNC_WEB_SALES_WINDOW_HOURS: "12",
          STOCK_SYNC_SAFETY_BUFFER: "1.9",
        } as unknown as NodeJS.ProcessEnv)
      ).toEqual({ maxAgeMinutes: 45, webSalesWindowHours: 12, safetyBuffer: 1 })
    })
  })

  it("no aplica nada si el ERP gobierna el catálogo", async () => {
    mocks.isErpCatalogOwner.mockResolvedValue(true)
    const result = await syncStockFromFile({ items: [{ sku: "A_38", stock: 9 }] }, NOW)
    expect(result).toMatchObject({ ok: false, reason: "erp_owner" })
    expect(mocks.findVariantsForStockSync).not.toHaveBeenCalled()
    expect(mocks.applyVariantStocks).not.toHaveBeenCalled()
  })

  it("rechaza un archivo más viejo que el máximo sin leer el catálogo", async () => {
    const result = await syncStockFromFile(
      { items: [{ sku: "A_38", stock: 9 }], generatedAt: "2026-12-16T12:00:00.000Z" },
      NOW
    )
    expect(result).toMatchObject({ ok: false, reason: "stale" })
    expect(mocks.findVariantsForStockSync).not.toHaveBeenCalled()
    expect(mocks.applyVariantStocks).not.toHaveBeenCalled()
  })

  it("acepta un archivo reciente y escribe solo lo que cambia", async () => {
    const result = await syncStockFromFile(
      {
        items: [
          { sku: "A_38", stock: 5 },
          { sku: "A_39", stock: 2 },
          { sku: "OTRO", stock: 1 },
        ],
        generatedAt: "2026-12-16T14:50:00.000Z",
      },
      NOW
    )
    expect(result).toMatchObject({ ok: true, dryRun: false, updated: 1, unchanged: 1, notFoundCount: 1 })
    expect(mocks.applyVariantStocks).toHaveBeenCalledWith([{ variantId: "v1", stock: 5, warehouseStock: 5 }])
    expect(mocks.copyWebStockToStores).not.toHaveBeenCalled()
  })

  it("con mirrorStores copia el stock nuevo a las tiendas físicas activas", async () => {
    const result = await syncStockFromFile({ items: [{ sku: "A_38", stock: 5 }], mirrorStores: true }, NOW)
    expect(mocks.copyWebStockToStores).toHaveBeenCalledWith(["v1"], ["t1", "t2"])
    expect(result).toMatchObject({ ok: true, storesMirrored: 2 })
  })

  it("con mirrorStores no copia nada si no hubo cambios o no hay tiendas", async () => {
    await syncStockFromFile({ items: [{ sku: "A_38", stock: 1 }], mirrorStores: true }, NOW)
    expect(mocks.findActivePhysicalStoreIds).not.toHaveBeenCalled()

    mocks.findActivePhysicalStoreIds.mockResolvedValue([])
    const result = await syncStockFromFile({ items: [{ sku: "A_38", stock: 5 }], mirrorStores: true }, NOW)
    expect(mocks.copyWebStockToStores).not.toHaveBeenCalled()
    expect(result).toMatchObject({ ok: true, storesMirrored: 0 })
  })

  it("resta lo apartado y las ventas web de la ventana configurada", async () => {
    vi.stubEnv("STOCK_SYNC_WEB_SALES_WINDOW_HOURS", "6")
    mocks.getReservedQuantities.mockResolvedValue(new Map([["v1", 1]]))
    mocks.getPaidQuantitiesSince.mockResolvedValue(new Map([["v1", 2]]))

    const result = await syncStockFromFile({ items: [{ sku: "A_38", stock: 5 }] }, NOW)

    expect(mocks.getPaidQuantitiesSince).toHaveBeenCalledWith(new Date("2026-12-16T09:00:00.000Z"))
    // La bodega web conserva la unidad apartada; lo vendible no.
    expect(mocks.applyVariantStocks).toHaveBeenCalledWith([{ variantId: "v1", stock: 2, warehouseStock: 3 }])
    expect(result).toMatchObject({ ok: true, heldBack: { reserved: 1, recentWebSales: 2, buffer: 0 } })
  })

  it("caso #AYL4TCG2: la talla apartada que el archivo trae en 0 queda sin respaldo aunque su stock no cambie", async () => {
    // La reserva ya bajó la talla a 0; Mekano dice que la última unidad se vendió en tienda.
    mocks.findVariantsForStockSync.mockResolvedValue([{ id: "v85", sku: "1176650-VWY_8.5", stock: 0 }])
    mocks.getReservedQuantities.mockResolvedValue(new Map([["v85", 1]]))
    mocks.rebalanceReservationBacking.mockResolvedValue(1)

    const result = await syncStockFromFile({ items: [{ sku: "1176650-VWY_8.5", stock: 0 }] }, NOW)

    // El stock no cambia (0 → 0), pero el respaldo se recalcula igual.
    expect(mocks.applyVariantStocks).toHaveBeenCalledWith([])
    expect(mocks.rebalanceReservationBacking).toHaveBeenCalledWith(new Map([["v85", 0]]))
    expect(result).toMatchObject({ ok: true, updated: 0, unchanged: 1, unbackedReservations: 1 })
    // El mapa interno por variante no sale en la respuesta.
    expect(result).not.toHaveProperty("fileStockByVariant")
  })

  it("pasa al recálculo las existencias del archivo antes de restar lo apartado", async () => {
    mocks.getReservedQuantities.mockResolvedValue(new Map([["v1", 1]]))

    const result = await syncStockFromFile({ items: [{ sku: "A_38", stock: 1 }, { sku: "A_39", stock: 4 }] }, NOW)

    expect(mocks.rebalanceReservationBacking).toHaveBeenCalledWith(
      new Map([
        ["v1", 1],
        ["v2", 4],
      ])
    )
    expect(result).toMatchObject({ ok: true, unbackedReservations: 0 })
  })

  it("en simulación informa las reservas sin respaldo y no recalcula nada", async () => {
    mocks.getReservedQuantities.mockResolvedValue(new Map([["v1", 2]]))

    const result = await syncStockFromFile({ items: [{ sku: "A_38", stock: 1 }], dryRun: true }, NOW)

    expect(result).toMatchObject({ ok: true, dryRun: true, unbackedReservations: 1 })
    expect(mocks.rebalanceReservationBacking).not.toHaveBeenCalled()
  })

  it("si el archivo se bloquea no recalcula el respaldo", async () => {
    mocks.isErpCatalogOwner.mockResolvedValue(true)
    await syncStockFromFile({ items: [{ sku: "A_38", stock: 0 }] }, NOW)
    expect(mocks.rebalanceReservationBacking).not.toHaveBeenCalled()
  })

  it("con la ventana en 0 no consulta las ventas web", async () => {
    vi.stubEnv("STOCK_SYNC_WEB_SALES_WINDOW_HOURS", "0")
    await syncStockFromFile({ items: [{ sku: "A_38", stock: 5 }] }, NOW)
    expect(mocks.getPaidQuantitiesSince).not.toHaveBeenCalled()
  })

  it("con el máximo de antigüedad en 0 no rechaza archivos viejos", async () => {
    vi.stubEnv("STOCK_SYNC_MAX_AGE_MINUTES", "0")
    const result = await syncStockFromFile(
      { items: [{ sku: "A_38", stock: 5 }], generatedAt: "2026-12-01T00:00:00.000Z" },
      NOW
    )
    expect(result.ok).toBe(true)
  })

  it("en simulación calcula el resultado y no escribe", async () => {
    const result = await syncStockFromFile({ items: [{ sku: "A_38", stock: 5 }], dryRun: true }, NOW)
    expect(result).toMatchObject({ ok: true, dryRun: true, updated: 1 })
    expect(mocks.applyVariantStocks).not.toHaveBeenCalled()
  })

  describe("archivo que deja medio catálogo en 0", () => {
    const variants = Array.from({ length: 40 }, (_, i) => ({ id: `v${i}`, sku: `S_${i}`, stock: 3 }))
    const items = variants.map((v) => ({ sku: v.sku, stock: 0 }))

    beforeEach(() => mocks.findVariantsForStockSync.mockResolvedValue(variants))

    it("lo bloquea y no escribe", async () => {
      const result = await syncStockFromFile({ items }, NOW)
      expect(result).toMatchObject({ ok: false, reason: "mass_zero", wentToZero: 40 })
      expect(mocks.applyVariantStocks).not.toHaveBeenCalled()
    })

    it("lo aplica si se envía force", async () => {
      const result = await syncStockFromFile({ items, force: true }, NOW)
      expect(result).toMatchObject({ ok: true, updated: 40, wentToZero: 40 })
      expect(mocks.applyVariantStocks).toHaveBeenCalledTimes(1)
    })
  })
})
