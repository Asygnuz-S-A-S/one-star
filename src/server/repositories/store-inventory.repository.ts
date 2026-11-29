import "server-only"
import { prisma } from "../db/prisma"

/** Lotes para no armar consultas con decenas de miles de ids a la vez. */
const CHUNK = 500

/** Tiendas físicas activas (nunca la bodega web). Si se pasan ids, solo esas. */
export async function findActivePhysicalStoreIds(storeIds?: string[]): Promise<string[]> {
  const rows = await prisma.storeLocation.findMany({
    where: {
      isActive: true,
      isWebWarehouse: false,
      ...(storeIds && storeIds.length > 0 ? { id: { in: storeIds } } : {}),
    },
    select: { id: true },
  })
  return rows.map((row) => row.id)
}

/**
 * Variantes de productos publicados (excepto la categoría excluida, p. ej. tarjetas de regalo).
 * Si se pasan ids de producto, solo las de esos productos. Con `includeUnpublished`, también
 * las de productos sin publicar.
 */
export async function findPublishedVariantIds(opts: {
  productIds?: string[]
  excludeCategorySlug?: string
  includeUnpublished?: boolean
}): Promise<string[]> {
  const rows = await prisma.variant.findMany({
    where: {
      product: {
        ...(opts.includeUnpublished ? {} : { isPublished: true }),
        ...(opts.productIds && opts.productIds.length > 0 ? { id: { in: opts.productIds } } : {}),
        ...(opts.excludeCategorySlug
          ? { NOT: { category: { is: { slug: opts.excludeCategorySlug } } } }
          : {}),
      },
    },
    select: { id: true },
  })
  return rows.map((row) => row.id)
}

/**
 * Fija el stock de cada variante en cada tienda física indicada.
 * Solo escribe filas con storeLocationId (tiendas); NUNCA toca el stock web (storeLocationId null)
 * ni Variant.stock. Crea la fila si no existe y la actualiza si ya existe.
 */
export async function setStoreInventory(
  variantIds: string[],
  storeIds: string[],
  stock: number
): Promise<{ updated: number; created: number }> {
  let updated = 0
  let created = 0
  if (variantIds.length === 0 || storeIds.length === 0) return { updated, created }

  for (let i = 0; i < variantIds.length; i += CHUNK) {
    const chunk = variantIds.slice(i, i + CHUNK)
    const result = await prisma.$transaction(async (tx) => {
      const upd = await tx.inventoryLevel.updateMany({
        where: { variantId: { in: chunk }, storeLocationId: { in: storeIds } },
        data: { stock },
      })
      const ins = await tx.inventoryLevel.createMany({
        data: chunk.flatMap((variantId) =>
          storeIds.map((storeLocationId) => ({ variantId, storeLocationId, stock }))
        ),
        skipDuplicates: true,
      })
      return { updated: upd.count, created: ins.count }
    })
    updated += result.updated
    created += result.created
  }
  return { updated, created }
}

/**
 * Copia a cada tienda física el stock web/general de cada variante (Variant.stock).
 * Igual que setStoreInventory: solo escribe filas de tiendas, nunca la bodega web ni Variant.stock.
 * Agrupa por cantidad para hacer pocas consultas.
 */
export async function copyWebStockToStores(
  variantIds: string[],
  storeIds: string[]
): Promise<{ updated: number; created: number }> {
  let updated = 0
  let created = 0
  if (variantIds.length === 0 || storeIds.length === 0) return { updated, created }

  const byStock = new Map<number, string[]>()
  for (let i = 0; i < variantIds.length; i += CHUNK) {
    const rows = await prisma.variant.findMany({
      where: { id: { in: variantIds.slice(i, i + CHUNK) } },
      select: { id: true, stock: true },
    })
    for (const row of rows) {
      const stock = Math.max(0, row.stock)
      const list = byStock.get(stock) ?? []
      list.push(row.id)
      byStock.set(stock, list)
    }
  }

  for (const [stock, ids] of byStock) {
    const result = await setStoreInventory(ids, storeIds, stock)
    updated += result.updated
    created += result.created
  }
  return { updated, created }
}
