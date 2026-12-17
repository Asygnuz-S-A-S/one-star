import "server-only"
import { z } from "zod"

/** Tope de filas por llamada: el catálogo completo cabe con margen. */
export const STOCK_SYNC_MAX_ITEMS = 20_000

const stockSyncItemSchema = z.object({
  sku: z.string().trim().min(1).max(120),
  // El ERP puede exportar saldos negativos o con decimales; se normalizan al planear.
  stock: z.number().finite().min(-1_000_000).max(1_000_000),
})

/**
 * Cuerpo de `POST /api/integrations/stock-sync`.
 * - `generatedAt`: cuándo se generó el archivo (ISO 8601). Con él se rechazan archivos viejos.
 * - `dryRun`: calcula y devuelve el resultado sin escribir.
 * - `force`: aplica aunque el archivo deje en 0 una parte anormal del catálogo.
 * - `mirrorStores`: copia el stock web nuevo a las tiendas físicas activas (recoger en tienda).
 */
export const stockSyncRequestSchema = z.object({
  items: z.array(stockSyncItemSchema).min(1).max(STOCK_SYNC_MAX_ITEMS),
  generatedAt: z.iso.datetime({ offset: true }).optional(),
  dryRun: z.boolean().optional(),
  force: z.boolean().optional(),
  mirrorStores: z.boolean().optional(),
  source: z.string().trim().max(120).optional(),
})

export type StockSyncRequest = z.infer<typeof stockSyncRequestSchema>
