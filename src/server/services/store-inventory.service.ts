import "server-only"

import { GIFT_CARD_CATEGORY_SLUG } from "@/lib/gift-card"
import {
  copyWebStockToStores,
  findActivePhysicalStoreIds,
  findPublishedVariantIds,
  setStoreInventory,
} from "@/server/repositories/store-inventory.repository"
import { SetStoreStockInputSchema, type SetStoreStockInput } from "@/server/validators/store-inventory.validator"

export interface SetStoreStockResult {
  /** Cantidad fija aplicada, o "stock web" si se copió el stock de cada talla. */
  cantidad: number | "stock web"
  tiendas: number
  variantes: number
  actualizadas: number
  creadas: number
}

/**
 * Fija el stock de las tiendas físicas (para recoger en tienda) sin tocar el stock web ni el general.
 * Con `cantidad`, el mismo número en todas las tallas; con `copiarStockWeb`, cada talla recibe su
 * propio stock web. Sin tiendaIds: todas las tiendas físicas activas. Sin productoIds: todos los
 * productos publicados (al copiar, también los no publicados), excepto tarjetas de regalo.
 */
export async function setPhysicalStoreStock(input: SetStoreStockInput): Promise<SetStoreStockResult> {
  const data = SetStoreStockInputSchema.parse(input)

  const storeIds = await findActivePhysicalStoreIds(data.tiendaIds)
  if (storeIds.length === 0) {
    throw new Error("No hay tiendas físicas activas que coincidan (la bodega web nunca se modifica).")
  }
  if (data.tiendaIds && storeIds.length !== new Set(data.tiendaIds).size) {
    throw new Error("Alguna tienda indicada no existe, está inactiva o es la bodega web.")
  }

  const copyWeb = data.copiarStockWeb === true
  const variantIds = await findPublishedVariantIds({
    productIds: data.productoIds,
    excludeCategorySlug: GIFT_CARD_CATEGORY_SLUG,
    // Copiar el stock real no infla nada, así que incluye también lo no publicado:
    // queda listo para recoger en tienda el día que se publique.
    ...(copyWeb ? { includeUnpublished: true } : {}),
  })
  if (variantIds.length === 0) {
    throw new Error("No hay variantes de productos publicados que coincidan.")
  }

  const { updated, created } = copyWeb
    ? await copyWebStockToStores(variantIds, storeIds)
    : await setStoreInventory(variantIds, storeIds, data.cantidad ?? 0)
  return {
    cantidad: copyWeb ? "stock web" : (data.cantidad ?? 0),
    tiendas: storeIds.length,
    variantes: variantIds.length,
    actualizadas: updated,
    creadas: created,
  }
}
