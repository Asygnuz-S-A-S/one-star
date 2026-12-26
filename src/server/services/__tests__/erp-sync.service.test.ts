import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

vi.mock("@/server/erp", () => ({
  getERPAdapter: vi.fn(),
  supportsCatalogSync: vi.fn(),
}))
vi.mock("@/server/db/prisma", () => ({ prisma: {} }))
vi.mock("@/server/repositories/order.repository", () => ({
  getReservedQuantities: vi.fn().mockResolvedValue(new Map()),
  rebalanceReservationBacking: vi.fn().mockResolvedValue(0),
}))
vi.mock("@/server/repositories/product-color.repository", () => ({
  findManyProductColors: vi.fn().mockResolvedValue([]),
}))
vi.mock("@/server/repositories/erp-sync-log.repository", () => ({
  createErpSyncLog: vi.fn().mockResolvedValue(undefined),
  findRecentErpSyncLogs: vi.fn().mockResolvedValue([]),
}))
vi.mock("@/server/repositories/store.repository", () => ({
  ensureErpStoreLocations: vi.fn().mockResolvedValue(new Map()),
}))
vi.mock("@/server/repositories/erp-catalog.repository", () => ({
  createCatalogProduct: vi.fn(),
  createCatalogVariant: vi.fn().mockResolvedValue({ id: "variant-created" }),
  replaceErpInventoryLevels: vi.fn().mockResolvedValue(0),
  createDefaultImportCategory: vi.fn(),
  ensureCatalogBrand: vi.fn(),
  ensureCatalogCategory: vi.fn(),
  fillDefaultCatalogProductCategories: vi.fn().mockResolvedValue(0),
  findCatalogProductBySlug: vi.fn(),
  findDefaultImportCategory: vi.fn(),
  fillMissingCatalogProductGenders: vi.fn().mockResolvedValue(0),
  updateCatalogProduct: vi.fn(),
  updateCatalogVariant: vi.fn(),
}))
vi.mock("@/server/repositories/erp-color-family.repository", () => ({
  applyErpColorFamilyKeyUpdates: vi.fn().mockResolvedValue({
    reconciliation: { plan: { actions: [], omissions: [], unchangedKeys: [] } },
  }),
}))
vi.mock("@/server/services/erp-sync-scheduler.service", () => ({
  getErpSyncSchedule: vi.fn(),
}))

import { getERPAdapter, supportsCatalogSync } from "@/server/erp"
import { createErpSyncLog } from "@/server/repositories/erp-sync-log.repository"
import { findRecentErpSyncLogs } from "@/server/repositories/erp-sync-log.repository"
import { findDefaultImportCategory } from "@/server/repositories/erp-catalog.repository"
import { applyErpColorFamilyKeyUpdates } from "@/server/repositories/erp-color-family.repository"
import { getErpSyncSchedule } from "@/server/services/erp-sync-scheduler.service"
import { ensureErpStoreLocations } from "@/server/repositories/store.repository"
import { getErpSyncStatus, runErpEndpointDiagnostics, syncCatalogFromERP } from "../erp-sync.service"

const mockGetERPAdapter = vi.mocked(getERPAdapter)
const mockSupportsCatalogSync = vi.mocked(supportsCatalogSync)
const mockCreateErpSyncLog = vi.mocked(createErpSyncLog)
const mockFindRecentErpSyncLogs = vi.mocked(findRecentErpSyncLogs)
const mockFindDefaultImportCategory = vi.mocked(findDefaultImportCategory)
const mockApplyColorFamilyKeys = vi.mocked(applyErpColorFamilyKeyUpdates)
const mockGetErpSyncSchedule = vi.mocked(getErpSyncSchedule)

/** Catálogo mínimo de un producto con una variante, parametrizado por stock. */
function catalogSnapshot({ stock }: { stock: number }) {
  return {
    groups: [
      {
        erpId: "parent-1",
        sku: "MODEL-BLK",
        name: "TENIS MODELO NEGRO",
        basePrice: 100_000,
        variants: [
          {
            erpId: "variant-1",
            sku: "MODEL-BLK_9",
            name: "TENIS MODELO NEGRO",
            basePrice: 100_000,
            stock,
          },
        ],
      },
    ],
    diagnostics: { sourceItemCount: 2, definitionCount: 1, variantCount: 1, groupCount: 1 },
    stock: {
      status: stock === 0 ? "all_zero" : "complete",
      complete: true,
      requestedCount: 1,
      resolvedCount: 1,
      totalStock: stock,
      missingCodes: [],
      errors: [],
    },
  }
}

describe("syncCatalogFromERP", () => {
  afterEach(() => vi.useRealTimers())

  beforeEach(() => {
    vi.clearAllMocks()
    delete process.env.ERP_CATALOG_WRITES_ENABLED
    mockSupportsCatalogSync.mockReturnValue(true)
    mockGetErpSyncSchedule.mockResolvedValue({
      enabled: true,
      intervalMinutes: 30,
      nextRunAt: "2026-08-06T12:30:00.000Z",
    })
  })

  it("expone la configuración automática persistida en el DTO del panel", async () => {
    mockGetERPAdapter.mockReturnValue({ ping: vi.fn().mockResolvedValue(true) } as never)
    mockFindRecentErpSyncLogs.mockResolvedValue([])
    mockGetErpSyncSchedule.mockResolvedValue({
      enabled: false,
      intervalMinutes: 120,
      nextRunAt: null,
    })

    const status = await getErpSyncStatus()

    expect(status).toMatchObject({
      autoSyncEnabled: false,
      autoSyncMinutes: 120,
      nextAutoSyncAt: null,
    })
  })

  it("expone que el catálogo no está disponible según el adaptador efectivo", async () => {
    mockGetERPAdapter.mockReturnValue({ ping: vi.fn().mockResolvedValue(false) } as never)
    mockSupportsCatalogSync.mockReturnValue(false)
    mockFindRecentErpSyncLogs.mockResolvedValue([])

    const status = await getErpSyncStatus()

    expect(status.catalogSyncAvailable).toBe(false)
  })

  it("importa el catálogo despublicado cuando el ERP reporta todo el stock en cero", async () => {
    process.env.ERP_CATALOG_WRITES_ENABLED = "true"
    mockFindDefaultImportCategory.mockResolvedValue({ id: "category" } as never)
    const repository = await import("@/server/repositories/erp-catalog.repository")
    vi.mocked(repository.findCatalogProductBySlug).mockResolvedValue(null as never)
    vi.mocked(repository.createCatalogProduct).mockResolvedValue({
      id: "created",
      variants: [],
    } as never)
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockResolvedValue({
        groups: [
          {
            erpId: "parent-1",
            sku: "MODEL-BLK",
            name: "TENIS MODELO NEGRO",
            basePrice: 100_000,
            variants: [
              {
                erpId: "variant-1",
                sku: "MODEL-BLK_9",
                name: "TENIS MODELO NEGRO",
                basePrice: 100_000,
                stock: 0,
              },
            ],
          },
        ],
        diagnostics: {
          sourceItemCount: 2,
          definitionCount: 1,
          variantCount: 1,
          groupCount: 1,
        },
        stock: {
          status: "all_zero",
          complete: true,
          requestedCount: 1,
          resolvedCount: 1,
          totalStock: 0,
          missingCodes: [],
          errors: [],
        },
      }),
      ping: vi.fn(),
    } as never)

    const result = await syncCatalogFromERP("MANUAL", { dryRun: false })

    expect(result).toMatchObject({ success: true, productCount: 1, variantCount: 1 })
    expect(repository.createCatalogProduct).toHaveBeenCalledWith(
      expect.objectContaining({ isPublished: false })
    )
    expect(result.warnings?.join(" ")).toContain("stock cero para todo el catálogo")
  })

  it("despublica un producto ERP existente que se quedó sin stock", async () => {
    process.env.ERP_CATALOG_WRITES_ENABLED = "true"
    mockFindDefaultImportCategory.mockResolvedValue({ id: "category" } as never)
    const repository = await import("@/server/repositories/erp-catalog.repository")
    vi.mocked(repository.findCatalogProductBySlug).mockResolvedValue({
      id: "existing-product",
      isPublished: true,
      variants: [{ id: "v1", sku: "MODEL-BLK_9", color: "" }],
    } as never)
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockResolvedValue(catalogSnapshot({ stock: 0 })),
      ping: vi.fn(),
    } as never)

    const result = await syncCatalogFromERP("MANUAL")

    expect(repository.updateCatalogProduct).toHaveBeenCalledWith(
      "existing-product",
      expect.objectContaining({ isPublished: false })
    )
    expect(repository.updateCatalogVariant).toHaveBeenCalledWith(
      "v1",
      expect.objectContaining({ stock: 0 })
    )
    expect(result.warnings?.join(" ")).toContain("despublicados")
  })

  it("descuenta del stock del ERP las unidades apartadas en checkouts abiertos", async () => {
    process.env.ERP_CATALOG_WRITES_ENABLED = "true"
    mockFindDefaultImportCategory.mockResolvedValue({ id: "category" } as never)
    const repository = await import("@/server/repositories/erp-catalog.repository")
    const orders = await import("@/server/repositories/order.repository")
    vi.mocked(orders.getReservedQuantities).mockResolvedValueOnce(new Map([["v1", 1]]))
    vi.mocked(repository.findCatalogProductBySlug).mockResolvedValue({
      id: "existing-product",
      isPublished: true,
      variants: [{ id: "v1", sku: "MODEL-BLK_9", color: "" }],
    } as never)
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockResolvedValue(catalogSnapshot({ stock: 4 })),
      ping: vi.fn(),
    } as never)

    await syncCatalogFromERP("MANUAL")

    expect(repository.updateCatalogVariant).toHaveBeenCalledWith("v1", expect.objectContaining({ stock: 3 }))
  })

  it("vuelve a publicar un producto ERP existente en cuanto el stock regresa", async () => {
    process.env.ERP_CATALOG_WRITES_ENABLED = "true"
    mockFindDefaultImportCategory.mockResolvedValue({ id: "category" } as never)
    const repository = await import("@/server/repositories/erp-catalog.repository")
    vi.mocked(repository.findCatalogProductBySlug).mockResolvedValue({
      id: "existing-product",
      isPublished: false,
      variants: [{ id: "v1", sku: "MODEL-BLK_9", color: "" }],
    } as never)
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockResolvedValue(catalogSnapshot({ stock: 4 })),
      ping: vi.fn(),
    } as never)

    const result = await syncCatalogFromERP("MANUAL")

    expect(repository.updateCatalogProduct).toHaveBeenCalledWith(
      "existing-product",
      expect.objectContaining({ isPublished: true })
    )
    expect(result.warnings).toBeUndefined()
  })

  it("dry-run valida y cuenta el catálogo sin escribir ni siquiera el historial", async () => {
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockResolvedValue({
        groups: [
          {
            erpId: "parent-1",
            sku: "MODEL-BLK",
            name: "TENIS MODELO NEGRO",
            basePrice: 100_000,
            variants: [
              {
                erpId: "variant-1",
                sku: "MODEL-BLK_9",
                name: "TENIS MODELO NEGRO",
                basePrice: 100_000,
                stock: 2,
              },
            ],
          },
        ],
        diagnostics: {
          sourceItemCount: 2,
          definitionCount: 1,
          variantCount: 1,
          groupCount: 1,
        },
        stock: {
          status: "complete",
          complete: true,
          requestedCount: 1,
          resolvedCount: 1,
          totalStock: 2,
          missingCodes: [],
          errors: [],
        },
      }),
      ping: vi.fn(),
    } as never)

    const result = await syncCatalogFromERP("MANUAL", { dryRun: true })

    expect(result).toMatchObject({
      success: true,
      dryRun: true,
      productCount: 1,
      variantCount: 1,
      definitionCount: 1,
    })
    expect(mockCreateErpSyncLog).not.toHaveBeenCalled()
  })

  it("rechaza una segunda sincronización mientras otra sigue en curso", async () => {
    let releaseFetch: ((value: unknown) => void) | undefined
    const fetchCatalog = vi.fn().mockImplementation(
      () => new Promise((resolve) => { releaseFetch = resolve })
    )
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog,
      ping: vi.fn(),
    } as never)

    const firstSync = syncCatalogFromERP("AUTO")
    await vi.waitFor(() => expect(fetchCatalog).toHaveBeenCalledTimes(1))

    const secondResult = await syncCatalogFromERP("MANUAL")

    expect(secondResult.success).toBe(false)
    expect(secondResult.error).toContain("ya hay una sincronización")
    expect(fetchCatalog).toHaveBeenCalledTimes(1)

    releaseFetch?.({
      groups: [],
      diagnostics: {
        sourceItemCount: 0,
        definitionCount: 0,
        variantCount: 0,
        groupCount: 0,
      },
      stock: {
        status: "partial",
        complete: false,
        requestedCount: 0,
        resolvedCount: 0,
        totalStock: 0,
        missingCodes: [],
        errors: [],
      },
    })
    await firstSync
  })

  it("reporta productos y variantes por separado en dry-run", async () => {
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockResolvedValue({
        groups: [
          {
            erpId: "parent-1",
            sku: "MODEL-BLK",
            name: "TENIS MODELO NEGRO",
            basePrice: 100_000,
            variants: [
              { erpId: "v-1", sku: "MODEL-BLK_9", name: "MODELO", basePrice: 100_000, stock: 1 },
              { erpId: "v-2", sku: "MODEL-BLK_10", name: "MODELO", basePrice: 100_000, stock: 1 },
            ],
          },
        ],
        diagnostics: {
          sourceItemCount: 3,
          definitionCount: 1,
          variantCount: 2,
          groupCount: 1,
        },
        stock: {
          status: "complete",
          complete: true,
          requestedCount: 2,
          resolvedCount: 2,
          totalStock: 2,
          missingCodes: [],
          errors: [],
        },
      }),
      ping: vi.fn(),
    } as never)

    const result = await syncCatalogFromERP("MANUAL", { dryRun: true })

    expect(result).toMatchObject({
      processedCount: 1,
      productCount: 1,
      variantCount: 2,
    })
  })

  it("mantiene pausadas las escrituras hasta habilitarlas explícitamente", async () => {
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockResolvedValue({
        groups: [
          {
            erpId: "parent-1",
            sku: "MODEL-BLK",
            name: "TENIS MODELO NEGRO",
            basePrice: 100_000,
            variants: [
              { erpId: "v-1", sku: "MODEL-BLK_9", name: "MODELO", basePrice: 100_000, stock: 2 },
            ],
          },
        ],
        diagnostics: {
          sourceItemCount: 2,
          definitionCount: 1,
          variantCount: 1,
          groupCount: 1,
        },
        stock: {
          status: "complete",
          complete: true,
          requestedCount: 1,
          resolvedCount: 1,
          totalStock: 2,
          missingCodes: [],
          errors: [],
        },
      }),
      ping: vi.fn(),
    } as never)

    const result = await syncCatalogFromERP("AUTO")

    expect(result.success).toBe(false)
    expect(result.error).toContain("escrituras del catálogo están pausadas")
    expect(mockFindDefaultImportCategory).not.toHaveBeenCalled()
  })

  it("guarda el desglose de stock por sede solo para las tiendas vinculadas al ERP", async () => {
    process.env.ERP_CATALOG_WRITES_ENABLED = "true"
    mockFindDefaultImportCategory.mockResolvedValue({ id: "category" } as never)
    const repository = await import("@/server/repositories/erp-catalog.repository")
    vi.mocked(repository.findCatalogProductBySlug).mockResolvedValue({
      id: "product-a",
      variants: [{ id: "variant-a", sku: "180361GRN_8", size: "8", color: "Verde" }],
    } as never)
    vi.mocked(ensureErpStoreLocations).mockResolvedValue(
      new Map([
        ["est-fundadores", "store-fundadores"],
        ["est-centro", "store-centro"],
      ])
    )
    vi.mocked(repository.replaceErpInventoryLevels).mockResolvedValue(4)
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockResolvedValue({
        groups: [
          {
            erpId: "erp-a",
            sku: "180361GRN",
            name: "SKECHERS VERDE",
            basePrice: 100_000,
            variants: [
              {
                erpId: "variant-erp-a",
                sku: "180361GRN_8",
                name: "SKECHERS VERDE",
                basePrice: 100_000,
                stock: 3,
                stockByLocation: [
                  { locationErpId: "est-fundadores", stock: 2 },
                  { locationErpId: "est-centro", stock: 1 },
                  { locationErpId: "est-desconocida", stock: 9 },
                ],
              },
              {
                erpId: "variant-erp-b",
                sku: "180361GRN_9",
                name: "SKECHERS VERDE",
                basePrice: 100_000,
                stock: 0,
                stockByLocation: [
                  { locationErpId: "est-fundadores", stock: 0 },
                  { locationErpId: "est-centro", stock: 0 },
                ],
              },
            ],
          },
        ],
        locations: [
          { erpId: "est-fundadores", name: "One Star Fundadores" },
          { erpId: "est-centro", name: "One Star Centro" },
        ],
        diagnostics: { sourceItemCount: 3, definitionCount: 1, variantCount: 2, groupCount: 1 },
        stock: {
          status: "complete",
          complete: true,
          requestedCount: 2,
          resolvedCount: 2,
          totalStock: 3,
          missingCodes: [],
          errors: [],
        },
      }),
      ping: vi.fn(),
    } as never)

    const result = await syncCatalogFromERP("MANUAL")

    expect(ensureErpStoreLocations).toHaveBeenCalledWith([
      { erpId: "est-fundadores", name: "One Star Fundadores" },
      { erpId: "est-centro", name: "One Star Centro" },
    ])
    expect(repository.replaceErpInventoryLevels).toHaveBeenCalledWith(
      ["store-fundadores", "store-centro"],
      [
        { variantId: "variant-a", storeLocationId: "store-fundadores", stock: 2 },
        { variantId: "variant-a", storeLocationId: "store-centro", stock: 1 },
        { variantId: "variant-created", storeLocationId: "store-fundadores", stock: 0 },
        { variantId: "variant-created", storeLocationId: "store-centro", stock: 0 },
      ]
    )
    expect(result).toMatchObject({
      success: true,
      storeStock: { locations: 2, inventoryLevels: 4 },
    })
  })

  it("reconcilia las claves opacas después de sincronizar productos y variantes", async () => {
    process.env.ERP_CATALOG_WRITES_ENABLED = "true"
    mockFindDefaultImportCategory.mockResolvedValue({ id: "category" } as never)
    const repository = await import("@/server/repositories/erp-catalog.repository")
    vi.mocked(repository.findCatalogProductBySlug).mockResolvedValue({
      id: "product-a",
      variants: [
        { id: "variant-a", sku: "180361GRN_8", size: "8", color: "Verde" },
      ],
    } as never)
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockResolvedValue({
        groups: [
          {
            erpId: "erp-a",
            sku: "180361GRN",
            name: "SKECHERS VERDE",
            basePrice: 100_000,
            colorFamilyKey: "loggro:004:180361",
            variants: [
              {
                erpId: "variant-erp-a",
                sku: "180361GRN_8",
                name: "SKECHERS VERDE",
                basePrice: 100_000,
                stock: 2,
              },
            ],
          },
        ],
        diagnostics: {
          sourceItemCount: 2,
          definitionCount: 1,
          variantCount: 1,
          groupCount: 1,
        },
        stock: {
          status: "complete",
          complete: true,
          requestedCount: 1,
          resolvedCount: 1,
          totalStock: 2,
          missingCodes: [],
          errors: [],
        },
      }),
      ping: vi.fn(),
    } as never)

    await syncCatalogFromERP("MANUAL")

    expect(mockApplyColorFamilyKeys).toHaveBeenCalledWith([
      { productId: "product-a", key: "loggro:004:180361" },
    ])
  })

  it("completa el género de un producto ERP existente que aún no está clasificado", async () => {
    process.env.ERP_CATALOG_WRITES_ENABLED = "true"
    mockFindDefaultImportCategory.mockResolvedValue({ id: "category" } as never)
    const repository = await import("@/server/repositories/erp-catalog.repository")
    vi.mocked(repository.findCatalogProductBySlug).mockResolvedValue({
      id: "product-women",
      gender: null,
      variants: [],
    } as never)
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockResolvedValue({
        groups: [
          {
            erpId: "erp-women",
            sku: "WOMEN-GRN",
            name: "TENIS SKECHERS MUJER VERDE",
            gender: "MUJER",
            basePrice: 100_000,
            variants: [
              {
                erpId: "variant-women",
                sku: "WOMEN-GRN_8",
                name: "TENIS SKECHERS MUJER VERDE",
                basePrice: 100_000,
                stock: 2,
              },
            ],
          },
        ],
        diagnostics: {
          sourceItemCount: 2,
          definitionCount: 1,
          variantCount: 1,
          groupCount: 1,
        },
        stock: {
          status: "complete",
          complete: true,
          requestedCount: 1,
          resolvedCount: 1,
          totalStock: 2,
          missingCodes: [],
          errors: [],
        },
      }),
      ping: vi.fn(),
    } as never)

    await syncCatalogFromERP("MANUAL")

    expect(repository.fillMissingCatalogProductGenders).toHaveBeenCalledWith([
      { erpId: "erp-women", gender: "MUJER" },
    ])
    expect(repository.updateCatalogProduct).toHaveBeenCalledWith(
      "product-women",
      expect.not.objectContaining({ gender: expect.anything() })
    )
  })

  it("crea los productos nuevos con el género normalizado por el adaptador", async () => {
    process.env.ERP_CATALOG_WRITES_ENABLED = "true"
    mockFindDefaultImportCategory.mockResolvedValue({ id: "category" } as never)
    const repository = await import("@/server/repositories/erp-catalog.repository")
    vi.mocked(repository.findCatalogProductBySlug).mockResolvedValue(null)
    vi.mocked(repository.createCatalogProduct).mockResolvedValue({
      id: "product-unisex",
      gender: "UNISEX",
      variants: [],
    } as never)
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockResolvedValue({
        groups: [
          {
            erpId: "erp-unisex",
            sku: "UNISEX-WHT",
            name: "TENIS CONVERSE UNISEX BLANCO",
            gender: "UNISEX",
            basePrice: 120_000,
            variants: [
              {
                erpId: "variant-unisex",
                sku: "UNISEX-WHT_9",
                name: "TENIS CONVERSE UNISEX BLANCO",
                basePrice: 120_000,
                stock: 1,
              },
            ],
          },
        ],
        diagnostics: {
          sourceItemCount: 2,
          definitionCount: 1,
          variantCount: 1,
          groupCount: 1,
        },
        stock: {
          status: "complete",
          complete: true,
          requestedCount: 1,
          resolvedCount: 1,
          totalStock: 1,
          missingCodes: [],
          errors: [],
        },
      }),
      ping: vi.fn(),
    } as never)

    await syncCatalogFromERP("MANUAL")

    expect(repository.createCatalogProduct).toHaveBeenCalledWith(
      expect.objectContaining({ gender: "UNISEX" })
    )
  })

  it("crea productos nuevos con la marca canónica sugerida por el adaptador", async () => {
    process.env.ERP_CATALOG_WRITES_ENABLED = "true"
    mockFindDefaultImportCategory.mockResolvedValue({ id: "category" } as never)
    const repository = await import("@/server/repositories/erp-catalog.repository")
    vi.mocked(repository.findCatalogProductBySlug).mockResolvedValue(null)
    vi.mocked(repository.ensureCatalogBrand).mockResolvedValue({
      id: "skechers-brand",
      slug: "skechers",
      name: "Skechers",
    } as never)
    vi.mocked(repository.createCatalogProduct).mockResolvedValue({
      id: "product-skechers",
      variants: [],
    } as never)
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockResolvedValue({
        groups: [
          {
            erpId: "erp-skechers",
            sku: "SKECHERS-BLK",
            name: "TENIS SKECHERS HOMBRE NEGRO",
            brandSuggestion: { slug: "skechers", name: "Skechers" },
            basePrice: 120_000,
            variants: [
              {
                erpId: "variant-skechers",
                sku: "SKECHERS-BLK_9",
                name: "TENIS SKECHERS HOMBRE NEGRO",
                basePrice: 120_000,
                stock: 1,
              },
            ],
          },
        ],
        diagnostics: {
          sourceItemCount: 2,
          definitionCount: 1,
          variantCount: 1,
          groupCount: 1,
        },
        stock: {
          status: "complete",
          complete: true,
          requestedCount: 1,
          resolvedCount: 1,
          totalStock: 1,
          missingCodes: [],
          errors: [],
        },
      }),
      ping: vi.fn(),
    } as never)

    await syncCatalogFromERP("MANUAL")

    expect(repository.ensureCatalogBrand).toHaveBeenCalledWith({
      slug: "skechers",
      name: "Skechers",
    })
    expect(repository.createCatalogProduct).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: "skechers-brand" })
    )
  })

  it("crea como no visible online un artículo que el adaptador identifica como interno", async () => {
    process.env.ERP_CATALOG_WRITES_ENABLED = "true"
    mockFindDefaultImportCategory.mockResolvedValue({ id: "category" } as never)
    const repository = await import("@/server/repositories/erp-catalog.repository")
    vi.mocked(repository.findCatalogProductBySlug).mockResolvedValue(null)
    vi.mocked(repository.createCatalogProduct).mockResolvedValue({
      id: "internal-bag",
      variants: [],
    } as never)
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockResolvedValue({
        groups: [
          {
            erpId: "erp-bag",
            sku: "BAG-L",
            name: "BOLSA TELA GRIS GRANDE",
            onlineCatalogExclusionReason: "INTERNAL_ITEM",
            basePrice: 2_000,
            variants: [
              {
                erpId: "variant-bag",
                sku: "BAG-L_UNICA",
                name: "BOLSA TELA GRIS GRANDE",
                basePrice: 2_000,
                stock: 1,
              },
            ],
          },
        ],
        diagnostics: {
          sourceItemCount: 2,
          definitionCount: 1,
          variantCount: 1,
          groupCount: 1,
        },
        stock: {
          status: "complete",
          complete: true,
          requestedCount: 1,
          resolvedCount: 1,
          totalStock: 1,
          missingCodes: [],
          errors: [],
        },
      }),
      ping: vi.fn(),
    } as never)

    await syncCatalogFromERP("MANUAL")

    expect(repository.createCatalogProduct).toHaveBeenCalledWith(
      expect.objectContaining({ isPublished: false })
    )
  })

  it("conserva la publicación elegida para un producto ERP existente", async () => {
    process.env.ERP_CATALOG_WRITES_ENABLED = "true"
    mockFindDefaultImportCategory.mockResolvedValue({ id: "category" } as never)
    const repository = await import("@/server/repositories/erp-catalog.repository")
    vi.mocked(repository.findCatalogProductBySlug).mockResolvedValue({
      id: "existing-product",
      isPublished: true,
      variants: [],
    } as never)
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockResolvedValue({
        groups: [
          {
            erpId: "erp-existing",
            sku: "EXISTING",
            name: "ARTICULO OBSEQUIO",
            onlineCatalogExclusionReason: "GIFT",
            basePrice: 5_000,
            variants: [
              {
                erpId: "variant-existing",
                sku: "EXISTING_UNICA",
                name: "ARTICULO OBSEQUIO",
                basePrice: 5_000,
                stock: 1,
              },
            ],
          },
        ],
        diagnostics: {
          sourceItemCount: 2,
          definitionCount: 1,
          variantCount: 1,
          groupCount: 1,
        },
        stock: {
          status: "complete",
          complete: true,
          requestedCount: 1,
          resolvedCount: 1,
          totalStock: 1,
          missingCodes: [],
          errors: [],
        },
      }),
      ping: vi.fn(),
    } as never)

    await syncCatalogFromERP("MANUAL")

    expect(repository.updateCatalogProduct).toHaveBeenCalledWith(
      "existing-product",
      expect.not.objectContaining({ isPublished: expect.anything() })
    )
  })

  it("conserva la marca de un producto existente aunque el ERP sugiera otra", async () => {
    process.env.ERP_CATALOG_WRITES_ENABLED = "true"
    mockFindDefaultImportCategory.mockResolvedValue({ id: "category" } as never)
    const repository = await import("@/server/repositories/erp-catalog.repository")
    vi.mocked(repository.findCatalogProductBySlug).mockResolvedValue({
      id: "product-reviewed",
      brandId: "manual-brand",
      variants: [],
    } as never)
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockResolvedValue({
        groups: [
          {
            erpId: "erp-reviewed",
            sku: "REVIEWED-BLK",
            name: "TENIS VANS NEGRO",
            brandSuggestion: { slug: "vans", name: "Vans" },
            basePrice: 100_000,
            variants: [
              {
                erpId: "variant-reviewed",
                sku: "REVIEWED-BLK_8",
                name: "TENIS VANS NEGRO",
                basePrice: 100_000,
                stock: 1,
              },
            ],
          },
        ],
        diagnostics: {
          sourceItemCount: 2,
          definitionCount: 1,
          variantCount: 1,
          groupCount: 1,
        },
        stock: {
          status: "complete",
          complete: true,
          requestedCount: 1,
          resolvedCount: 1,
          totalStock: 1,
          missingCodes: [],
          errors: [],
        },
      }),
      ping: vi.fn(),
    } as never)

    await syncCatalogFromERP("MANUAL")

    expect(repository.ensureCatalogBrand).not.toHaveBeenCalled()
    expect(repository.updateCatalogProduct).toHaveBeenCalledWith(
      "product-reviewed",
      expect.not.objectContaining({ brandId: expect.anything() })
    )
  })

  it("crea un producto nuevo dentro de la categoría sugerida por el adaptador", async () => {
    process.env.ERP_CATALOG_WRITES_ENABLED = "true"
    mockFindDefaultImportCategory.mockResolvedValue({ id: "default-category" } as never)
    const repository = await import("@/server/repositories/erp-catalog.repository")
    vi.mocked(repository.findCatalogProductBySlug).mockResolvedValue(null)
    vi.mocked(repository.ensureCatalogCategory).mockResolvedValue({
      id: "sandals-category",
      slug: "chanclas-y-sandalias",
    } as never)
    vi.mocked(repository.createCatalogProduct).mockResolvedValue({
      id: "product-sandals",
      variants: [],
    } as never)
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockResolvedValue({
        groups: [
          {
            erpId: "erp-sandals",
            sku: "SANDALS-BLK",
            name: "SANDALIA MUJER NEGRA",
            categorySuggestion: {
              slug: "chanclas-y-sandalias",
              name: "Chanclas y Sandalias",
            },
            basePrice: 120_000,
            variants: [
              {
                erpId: "variant-sandals",
                sku: "SANDALS-BLK_8",
                name: "SANDALIA MUJER NEGRA",
                basePrice: 120_000,
                stock: 1,
              },
            ],
          },
        ],
        diagnostics: {
          sourceItemCount: 2,
          definitionCount: 1,
          variantCount: 1,
          groupCount: 1,
        },
        stock: {
          status: "complete",
          complete: true,
          requestedCount: 1,
          resolvedCount: 1,
          totalStock: 1,
          missingCodes: [],
          errors: [],
        },
      }),
      ping: vi.fn(),
    } as never)

    await syncCatalogFromERP("MANUAL")

    expect(repository.ensureCatalogCategory).toHaveBeenCalledWith({
      slug: "chanclas-y-sandalias",
      name: "Chanclas y Sandalias",
    })
    expect(repository.createCatalogProduct).toHaveBeenCalledWith(
      expect.objectContaining({ categoryId: "sandals-category" })
    )
  })

  it("conserva Sin Categoría en productos existentes para no reinterpretar una decisión manual", async () => {
    process.env.ERP_CATALOG_WRITES_ENABLED = "true"
    mockFindDefaultImportCategory.mockResolvedValue({ id: "default-category" } as never)
    const repository = await import("@/server/repositories/erp-catalog.repository")
    vi.mocked(repository.findCatalogProductBySlug).mockResolvedValue({
      id: "product-accessory",
      categoryId: "default-category",
      variants: [],
    } as never)
    vi.mocked(repository.ensureCatalogCategory).mockResolvedValue({
      id: "accessories-category",
      slug: "accesorios",
    } as never)
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockResolvedValue({
        groups: [
          {
            erpId: "erp-accessory",
            sku: "CAP-RED",
            name: "GORRA NEW ERA ROJA",
            categorySuggestion: { slug: "accesorios", name: "Accesorios" },
            basePrice: 100_000,
            variants: [
              {
                erpId: "variant-accessory",
                sku: "CAP-RED_UNICA",
                name: "GORRA NEW ERA ROJA",
                basePrice: 100_000,
                stock: 1,
              },
            ],
          },
        ],
        diagnostics: {
          sourceItemCount: 2,
          definitionCount: 1,
          variantCount: 1,
          groupCount: 1,
        },
        stock: {
          status: "complete",
          complete: true,
          requestedCount: 1,
          resolvedCount: 1,
          totalStock: 1,
          missingCodes: [],
          errors: [],
        },
      }),
      ping: vi.fn(),
    } as never)

    await syncCatalogFromERP("MANUAL")

    expect(repository.ensureCatalogCategory).not.toHaveBeenCalled()
    expect(repository.fillDefaultCatalogProductCategories).not.toHaveBeenCalled()
    expect(repository.updateCatalogProduct).toHaveBeenCalledWith(
      "product-accessory",
      expect.not.objectContaining({ categoryId: expect.anything() })
    )
  })

  it("conserva el género asignado manualmente aunque el ERP sugiera otro", async () => {
    process.env.ERP_CATALOG_WRITES_ENABLED = "true"
    mockFindDefaultImportCategory.mockResolvedValue({ id: "category" } as never)
    const repository = await import("@/server/repositories/erp-catalog.repository")
    vi.mocked(repository.findCatalogProductBySlug).mockResolvedValue({
      id: "product-reviewed",
      gender: "HOMBRE",
      variants: [],
    } as never)
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockResolvedValue({
        groups: [
          {
            erpId: "erp-reviewed",
            sku: "REVIEWED-BLK",
            name: "TENIS MUJER NEGRO",
            gender: "MUJER",
            basePrice: 100_000,
            variants: [
              {
                erpId: "variant-reviewed",
                sku: "REVIEWED-BLK_8",
                name: "TENIS MUJER NEGRO",
                basePrice: 100_000,
                stock: 1,
              },
            ],
          },
        ],
        diagnostics: {
          sourceItemCount: 2,
          definitionCount: 1,
          variantCount: 1,
          groupCount: 1,
        },
        stock: {
          status: "complete",
          complete: true,
          requestedCount: 1,
          resolvedCount: 1,
          totalStock: 1,
          missingCodes: [],
          errors: [],
        },
      }),
      ping: vi.fn(),
    } as never)

    await syncCatalogFromERP("MANUAL")

    expect(repository.updateCatalogProduct).toHaveBeenCalledWith(
      "product-reviewed",
      expect.not.objectContaining({ gender: expect.anything() })
    )
  })

  it("sanea el error antes de persistirlo y devolverlo", async () => {
    mockGetERPAdapter.mockReturnValue({
      fetchCatalog: vi.fn().mockRejectedValue(
        new Error("Bearer secret-token https://user:pass@api.loggro.com/items?token=abc")
      ),
      ping: vi.fn(),
    } as never)

    const result = await syncCatalogFromERP("MANUAL")

    expect(result.error).toContain("[REDACTADO]")
    expect(result.error).not.toContain("secret-token")
    expect(result.error).not.toContain("user:pass")
    expect(mockCreateErpSyncLog).toHaveBeenCalledWith(
      expect.objectContaining({ error: result.error })
    )
  })

  it("sanea también los errores históricos al construir el DTO del panel", async () => {
    mockGetERPAdapter.mockReturnValue({ ping: vi.fn().mockResolvedValue(true) } as never)
    mockFindRecentErpSyncLogs.mockResolvedValue([
      {
        id: "log-1",
        provider: "loggro",
        trigger: "AUTO",
        success: false,
        processedCount: 0,
        error: "token=historical-secret",
        durationMs: 50,
        createdAt: new Date("2026-08-06T12:00:00Z"),
      },
    ] as never)

    const status = await getErpSyncStatus()

    expect(status.last?.error).toContain("[REDACTADO]")
    expect(status.last?.error).not.toContain("historical-secret")
  })

  it("conserva resultados parciales del diagnóstico y sanea cada detalle", async () => {
    mockGetERPAdapter.mockReturnValue({
      ping: vi.fn(),
      diagnoseEndpoints: vi.fn().mockResolvedValue([
        {
          endpoint: "connection",
          status: "healthy",
          httpStatus: 200,
          latencyMs: 8,
          detail: "Bearer secret connection ok",
        },
        {
          endpoint: "stock",
          status: "error",
          httpStatus: 503,
          latencyMs: 30,
          detail: "token=private stock unavailable",
        },
      ]),
    } as never)

    const result = await runErpEndpointDiagnostics()

    expect(result.results).toHaveLength(3)
    expect(result.results.map((probe) => probe.endpoint)).toEqual([
      "connection",
      "catalog",
      "stock",
    ])
    expect(result.results[0].detail).not.toContain("secret")
    expect(result.results[1]).toMatchObject({ endpoint: "catalog", status: "error" })
    expect(result.results[2]).toMatchObject({ endpoint: "stock", httpStatus: 503 })
    expect(result.results[2].detail).not.toContain("private")
  })

  it("informa que el diagnóstico detallado no está soportado por el adaptador", async () => {
    mockGetERPAdapter.mockReturnValue({ ping: vi.fn() } as never)

    const result = await runErpEndpointDiagnostics()

    expect(result.results).toHaveLength(3)
    expect(result.results.every((probe) => probe.status === "unsupported")).toBe(true)
  })

  it("convierte un fallo general del adaptador en tres resultados seguros", async () => {
    mockGetERPAdapter.mockReturnValue({
      ping: vi.fn(),
      diagnoseEndpoints: vi.fn().mockRejectedValue(new Error("token=private")),
    } as never)

    const result = await runErpEndpointDiagnostics()

    expect(result.results).toHaveLength(3)
    expect(result.results.every((probe) => probe.status === "error")).toBe(true)
    expect(result.results.every((probe) => !probe.detail.includes("private"))).toBe(true)
  })

  it("normaliza duplicados, faltantes y campos runtime inválidos a tres probes seguros", async () => {
    mockGetERPAdapter.mockReturnValue({
      ping: vi.fn(),
      diagnoseEndpoints: vi.fn().mockResolvedValue([
        {
          endpoint: "connection",
          status: "healthy",
          httpStatus: 200,
          latencyMs: 5,
          detail: "Conexión válida.",
        },
        {
          endpoint: "connection",
          status: "healthy",
          httpStatus: 200,
          latencyMs: 6,
          detail: "Duplicado.",
        },
        {
          endpoint: "stock",
          status: "inventado",
          httpStatus: 999,
          latencyMs: Number.NaN,
          detail: { raw: "private" },
        },
        {
          endpoint: "unknown",
          status: "healthy",
          httpStatus: 200,
          latencyMs: 1,
          detail: "No debe salir",
        },
      ]),
    } as never)

    const result = await runErpEndpointDiagnostics()

    expect(result.results.map((probe) => probe.endpoint)).toEqual([
      "connection",
      "catalog",
      "stock",
    ])
    expect(result.results.every((probe) => probe.status === "error")).toBe(true)
    expect(result.results.every((probe) => probe.httpStatus === null)).toBe(true)
    expect(result.results.every((probe) => probe.latencyMs === 0)).toBe(true)
    expect(JSON.stringify(result)).not.toContain("private")
    expect(JSON.stringify(result)).not.toContain("unknown")
  })

  it("asigna checkedAt cuando finaliza el adaptador", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-08-06T12:00:00.000Z"))
    mockGetERPAdapter.mockReturnValue({
      ping: vi.fn(),
      diagnoseEndpoints: vi.fn().mockImplementation(async () => {
        vi.setSystemTime(new Date("2026-08-06T12:00:05.000Z"))
        return []
      }),
    } as never)

    const result = await runErpEndpointDiagnostics()

    expect(result.checkedAt).toBe("2026-08-06T12:00:05.000Z")
    vi.useRealTimers()
  })

  it("rechaza una segunda ejecución concurrente sin invocar dos veces el adaptador", async () => {
    let release: ((value: unknown[]) => void) | undefined
    const diagnoseEndpoints = vi.fn().mockImplementation(
      () => new Promise<unknown[]>((resolve) => { release = resolve })
    )
    mockGetERPAdapter.mockReturnValue({ ping: vi.fn(), diagnoseEndpoints } as never)

    const first = runErpEndpointDiagnostics()
    await vi.waitFor(() => expect(diagnoseEndpoints).toHaveBeenCalledOnce())
    const second = await runErpEndpointDiagnostics()

    expect(diagnoseEndpoints).toHaveBeenCalledOnce()
    expect(second.results).toHaveLength(3)
    expect(second.results.every((probe) => probe.status === "error")).toBe(true)

    release?.([])
    await first
  })
})
