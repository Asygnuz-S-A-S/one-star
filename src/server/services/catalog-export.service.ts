import "server-only"

import * as XLSX from "xlsx"
import {
  findPhysicalStoresForExport,
  findProductsForCatalogExport,
} from "@/server/repositories/catalog-export.repository"

type ExportProduct = Awaited<ReturnType<typeof findProductsForCatalogExport>>[number]
type ExportStore = Awaited<ReturnType<typeof findPhysicalStoresForExport>>[number]

export const CATALOG_EXPORT_BASE_HEADERS = [
  "SKU",
  "Nombre del producto",
  "Marca",
  "Categoría",
  "Género",
  "Precio",
  "¿En oferta?",
  "Precio de oferta",
  "Talla",
  "Color",
  "Stock",
] as const

/**
 * Filas del catálogo en el mismo formato que lee el importador: una fila por talla, con el
 * stock web y una columna "Stock <tienda>" por sede. Reimportar el archivo sin cambios no
 * modifica nada; si una sede no tiene inventario cargado, su celda queda en blanco (el
 * importador deja intacta esa sede).
 */
export function buildCatalogExportRows(products: ExportProduct[], stores: ExportStore[]) {
  const headers = [
    ...CATALOG_EXPORT_BASE_HEADERS,
    ...stores.map((store) => `Stock ${store.name}`),
    "Publicado",
  ]
  const rows: (string | number)[][] = [headers]

  for (const product of products) {
    for (const variant of product.variants) {
      const byStore = new Map(
        variant.inventory
          .filter((level) => level.storeLocationId !== null)
          .map((level) => [level.storeLocationId as string, level.stock])
      )
      rows.push([
        variant.sku,
        product.name,
        product.brand?.name ?? "",
        product.category.name,
        product.gender ?? "",
        Number(product.basePrice),
        product.isOnSale ? "SI" : "NO",
        product.isOnSale && product.salePrice !== null ? Number(product.salePrice) : "",
        variant.size,
        variant.color,
        variant.stock,
        ...stores.map((store) => byStore.get(store.id) ?? ""),
        product.isPublished ? "SI" : "NO",
      ])
    }
  }
  return rows
}

/** Excel (.xlsx) con el catálogo actual completo, listo para editar y volver a importar. */
export async function exportCatalogWorkbook(): Promise<Buffer> {
  const [products, stores] = await Promise.all([
    findProductsForCatalogExport(),
    findPhysicalStoresForExport(),
  ])
  const sheet = XLSX.utils.aoa_to_sheet(buildCatalogExportRows(products, stores))
  sheet["!cols"] = [{ wch: 18 }, { wch: 48 }, { wch: 14 }, { wch: 16 }]
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, "Catálogo")
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer
}
