import "server-only"

import { isMassZeroDrop, planStockSync, type StockSyncPlan } from "@/lib/stock-sync"
import { getReservedQuantities, rebalanceReservationBacking } from "@/server/repositories/order.repository"
import {
  applyVariantStocks,
  findVariantsForStockSync,
  getPaidQuantitiesSince,
} from "@/server/repositories/stock-sync.repository"
import { copyWebStockToStores, findActivePhysicalStoreIds } from "@/server/repositories/store-inventory.repository"
import { isErpCatalogOwner } from "@/server/services/catalog-source.service"
import type { StockSyncRequest } from "@/server/validators/stock-sync.validator"

/** Antigüedad máxima del archivo, en minutos, si no se configura otra. */
export const DEFAULT_STOCK_SYNC_MAX_AGE_MINUTES = 120
/** Ventana de ventas web que el ERP aún no descuenta, en horas, si no se configura otra. */
export const DEFAULT_STOCK_SYNC_WEB_SALES_WINDOW_HOURS = 24

export type StockSyncBlockReason = "erp_owner" | "stale" | "mass_zero"

type StockSyncStats = Omit<StockSyncPlan, "updates" | "fileStockByVariant"> & { updated: number }

export type StockSyncResult =
  | ({ ok: true; dryRun: boolean; storesMirrored: number } & StockSyncStats)
  | ({ ok: false; reason: StockSyncBlockReason; message: string } & Partial<StockSyncStats>)

function readNonNegativeNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

export function getStockSyncSettings(env: NodeJS.ProcessEnv = process.env) {
  return {
    maxAgeMinutes: readNonNegativeNumber(env.STOCK_SYNC_MAX_AGE_MINUTES, DEFAULT_STOCK_SYNC_MAX_AGE_MINUTES),
    webSalesWindowHours: readNonNegativeNumber(
      env.STOCK_SYNC_WEB_SALES_WINDOW_HOURS,
      DEFAULT_STOCK_SYNC_WEB_SALES_WINDOW_HOURS
    ),
    safetyBuffer: Math.floor(readNonNegativeNumber(env.STOCK_SYNC_SAFETY_BUFFER, 0)),
  }
}

function toStats(plan: StockSyncPlan): StockSyncStats {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- el mapa por variante no va en la respuesta
  const { updates, fileStockByVariant, ...rest } = plan
  return { ...rest, updated: updates.length }
}

/**
 * Actualiza el stock web con un archivo de SKU + existencias.
 * Solo toca `Variant.stock` de los SKU que vienen en el archivo: no crea
 * productos, no cambia precios ni publicación, y deja igual lo que no viene.
 */
export async function syncStockFromFile(request: StockSyncRequest, now: Date = new Date()): Promise<StockSyncResult> {
  // Con un ERP conectado el stock lo gobierna su sincronización, no un archivo.
  if (await isErpCatalogOwner()) {
    return {
      ok: false,
      reason: "erp_owner",
      message: "El catálogo lo gobierna el ERP conectado. Cambia la fuente a ARCHIVO en /admin/integraciones.",
    }
  }

  const settings = getStockSyncSettings()

  if (request.generatedAt && settings.maxAgeMinutes > 0) {
    const ageMinutes = (now.getTime() - new Date(request.generatedAt).getTime()) / 60_000
    if (ageMinutes > settings.maxAgeMinutes) {
      return {
        ok: false,
        reason: "stale",
        message: `El archivo tiene ${Math.round(ageMinutes)} min y el máximo es ${settings.maxAgeMinutes}. No se cambió nada.`,
      }
    }
  }

  const since = new Date(now.getTime() - settings.webSalesWindowHours * 60 * 60 * 1000)
  const [variants, reserved, recentWebSales] = await Promise.all([
    findVariantsForStockSync(),
    getReservedQuantities(),
    settings.webSalesWindowHours > 0 ? getPaidQuantitiesSince(since) : Promise.resolve(new Map<string, number>()),
  ])

  const plan = planStockSync({
    items: request.items,
    variants,
    reserved,
    recentWebSales,
    safetyBuffer: settings.safetyBuffer,
  })
  const stats = toStats(plan)

  if (!request.force && isMassZeroDrop(plan)) {
    return {
      ok: false,
      reason: "mass_zero",
      message:
        `El archivo dejaría en 0 ${plan.wentToZero} de ${plan.matchedWithStockBefore} tallas que hoy tienen stock. ` +
        "Parece un archivo incompleto: no se cambió nada. Si es correcto, reenvíalo con force: true.",
      ...stats,
    }
  }

  if (request.dryRun) return { ok: true, dryRun: true, storesMirrored: 0, ...stats }

  await applyVariantStocks(
    plan.updates.map((u) => ({ variantId: u.variantId, stock: u.stockAfter, warehouseStock: u.warehouseStock }))
  )

  // Lo apartado que el archivo ya no respalda (se vendió por fuera de la web) no
  // vuelve a la venta si ese pedido no se paga. Corre también en las tallas que no
  // cambiaron: una reserva de la última unidad deja el stock en 0 antes y después.
  const unbackedReservations = await rebalanceReservationBacking(plan.fileStockByVariant)

  // Opcional: las tiendas físicas siguen al stock web para «recoger en tienda».
  let storesMirrored = 0
  if (request.mirrorStores && plan.updates.length > 0) {
    const storeIds = await findActivePhysicalStoreIds()
    if (storeIds.length > 0) {
      await copyWebStockToStores(
        plan.updates.map((u) => u.variantId),
        storeIds
      )
      storesMirrored = storeIds.length
    }
  }

  return { ok: true, dryRun: false, storesMirrored, ...stats, unbackedReservations }
}
