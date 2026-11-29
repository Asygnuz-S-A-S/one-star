import { describe, expect, it, vi } from "vitest"
import * as XLSX from "xlsx"

vi.mock("server-only", () => ({}))

const repo = vi.hoisted(() => ({
  findProductsForCatalogExport: vi.fn(),
  findPhysicalStoresForExport: vi.fn(),
}))
vi.mock("@/server/repositories/catalog-export.repository", () => repo)

import { buildCatalogExportRows, exportCatalogWorkbook } from "../catalog-export.service"

const stores = [
  { id: "s-cen", name: "One Star Centro" },
  { id: "s-fun", name: "One Star Fundadores" },
]

const product = {
  name: "TENIS NEW BALANCE 327 MUJER LILA",
  gender: "MUJER",
  basePrice: { toString: () => "529900" } as unknown as number,
  isOnSale: true,
  salePrice: 450400 as unknown as number,
  isPublished: true,
  brand: { name: "New Balance" },
  category: { name: "Lifestyle" },
  variants: [
    {
      sku: "W327COA_6",
      size: "6",
      color: "LILA",
      stock: 2,
      inventory: [
        { storeLocationId: null, stock: 2 },
        { storeLocationId: "s-fun", stock: 1 },
      ],
    },
  ],
}

describe("buildCatalogExportRows", () => {
  it("arma una fila por talla con los encabezados que entiende el importador y el stock de cada tienda", () => {
    const rows = buildCatalogExportRows([product] as never, stores)
    expect(rows[0]).toEqual([
      "SKU", "Nombre del producto", "Marca", "Categoría", "Género", "Precio", "¿En oferta?",
      "Precio de oferta", "Talla", "Color", "Stock", "Stock One Star Centro", "Stock One Star Fundadores", "Publicado",
    ])
    // Sin inventario cargado en Centro: celda en blanco (el importador deja intacta esa sede)
    expect(rows[1]).toEqual([
      "W327COA_6", "TENIS NEW BALANCE 327 MUJER LILA", "New Balance", "Lifestyle", "MUJER", 529900, "SI",
      450400, "6", "LILA", 2, "", 1, "SI",
    ])
  })

  it("deja vacío el precio de oferta si el producto no está en oferta", () => {
    const rows = buildCatalogExportRows([{ ...product, isOnSale: false, brand: null, gender: null }] as never, [])
    expect(rows[1].slice(2, 8)).toEqual(["", "Lifestyle", "", 529900, "NO", ""])
  })
})

describe("exportCatalogWorkbook", () => {
  it("genera un .xlsx con la hoja Catálogo", async () => {
    repo.findProductsForCatalogExport.mockResolvedValue([product])
    repo.findPhysicalStoresForExport.mockResolvedValue(stores)
    const buffer = await exportCatalogWorkbook()
    const book = XLSX.read(buffer, { type: "buffer" })
    expect(book.SheetNames).toEqual(["Catálogo"])
    const data = XLSX.utils.sheet_to_json<Record<string, unknown>>(book.Sheets["Catálogo"])
    expect(data[0]).toMatchObject({ SKU: "W327COA_6", Stock: 2, "Stock One Star Fundadores": 1 })
  })
})
