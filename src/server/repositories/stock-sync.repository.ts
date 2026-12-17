import "server-only"
import { prisma } from "../db/prisma"

/** Tallas por transacción: el primer cargue puede tocar miles. */
const UPDATE_CHUNK_SIZE = 100

export interface VariantStockRow {
  id: string
  sku: string
  stock: number
}

/** Todas las tallas de la tienda con su stock web actual. */
export async function findVariantsForStockSync(): Promise<VariantStockRow[]> {
  return prisma.variant.findMany({
    select: { id: true, sku: true, stock: true },
  })
}

/**
 * Unidades pagadas por la web desde `since`, por variante. El archivo del ERP
 * no las descuenta hasta que alguien registra la venta allá.
 */
export async function getPaidQuantitiesSince(since: Date): Promise<Map<string, number>> {
  const rows = await prisma.orderItem.groupBy({
    by: ["variantId"],
    where: {
      variantId: { not: null },
      order: { paymentStatus: "APPROVED", paidAt: { gte: since } },
    },
    _sum: { quantity: true },
  })
  return new Map(rows.flatMap((row) => (row.variantId ? [[row.variantId, row._sum.quantity ?? 0] as const] : [])))
}

export interface VariantStockWrite {
  variantId: string
  /** Stock vendible (`Variant.stock`). */
  stock: number
  /** Existencias de la bodega web (`InventoryLevel` sin tienda). */
  warehouseStock: number
}

/**
 * Escribe el stock web de cada talla (valor absoluto) en los dos lugares donde
 * vive: `Variant.stock` y la fila de la bodega web de `InventoryLevel`. El
 * formulario de producto del admin guarda el stock a partir de esa fila: si no
 * se actualiza, al guardar un producto volvería el número viejo.
 * Nunca toca las filas de las tiendas físicas. Devuelve cuántas tallas escribió.
 */
export async function applyVariantStocks(updates: ReadonlyArray<VariantStockWrite>): Promise<number> {
  let written = 0
  for (let start = 0; start < updates.length; start += UPDATE_CHUNK_SIZE) {
    const chunk = updates.slice(start, start + UPDATE_CHUNK_SIZE)
    await prisma.$transaction(
      chunk.flatMap((update) => [
        prisma.variant.update({
          where: { id: update.variantId },
          data: { stock: update.stock },
          select: { id: true },
        }),
        // La restricción única no cubre filas con tienda nula: se reemplaza la fila.
        prisma.inventoryLevel.deleteMany({
          where: { variantId: update.variantId, storeLocationId: null },
        }),
        prisma.inventoryLevel.create({
          data: { variantId: update.variantId, storeLocationId: null, stock: update.warehouseStock },
          select: { id: true },
        }),
      ])
    )
    written += chunk.length
  }
  return written
}
