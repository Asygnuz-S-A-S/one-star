/**
 * Plan de una sincronización de «solo stock» desde un archivo externo
 * (SKU + existencias). Funciones puras: no leen ni escriben la base.
 *
 * El archivo trae las existencias físicas del ERP, que todavía incluyen:
 *  - lo apartado por pedidos web sin pagar (reserva de 15 min), y
 *  - lo vendido por la web hace poco, que el ERP aún no ha registrado.
 * Las dos se restan antes de escribir; si no, cada sincronización «devolvería»
 * unidades que ya no están disponibles.
 */

/** Máximo de SKU sin cruzar / sin venir que se devuelven como muestra. */
export const STOCK_SYNC_SAMPLE_SIZE = 100

/**
 * Protección contra un archivo malo: si más de esta fracción de las tallas que
 * hoy tienen stock quedaría en 0, no se aplica nada (salvo `force`).
 */
export const STOCK_SYNC_MAX_ZERO_SHARE = 0.3

/** La protección anterior solo aplica a partir de este número de tallas en 0. */
export const STOCK_SYNC_MIN_ZERO_COUNT = 25

export interface StockSyncItem {
  sku: string
  stock: number
}

export interface StockSyncVariant {
  id: string
  sku: string
  stock: number
}

export interface StockSyncUpdate {
  variantId: string
  sku: string
  stockBefore: number
  /** Stock vendible que queda en la web (`Variant.stock`). */
  stockAfter: number
  /** Existencias de la bodega web: lo vendible más lo apartado por pedidos sin pagar. */
  warehouseStock: number
}

export interface StockSyncPlan {
  /** Filas recibidas en el archivo. */
  received: number
  /** SKU distintos después de unir los repetidos. */
  uniqueSkus: number
  /** SKU que venían más de una vez (sus cantidades se sumaron). */
  duplicatedSkus: number
  /** SKU del archivo que existen en la tienda. */
  matched: number
  updates: StockSyncUpdate[]
  unchanged: number
  /** Tallas que tenían stock y quedan en 0. */
  wentToZero: number
  /** Tallas que estaban en 0 y vuelven a tener stock. */
  backInStock: number
  notFoundCount: number
  notFound: string[]
  /** Tallas de la tienda con stock que no vinieron en el archivo (no se tocan). */
  notInFileCount: number
  notInFile: string[]
  /** Unidades que el archivo traía y no se publican, por motivo. */
  heldBack: { reserved: number; recentWebSales: number; buffer: number }
  /** Tallas con stock antes de aplicar, entre las que cruzaron. */
  matchedWithStockBefore: number
  /**
   * Unidades apartadas por pedidos sin pagar que el archivo ya no respalda (se
   * vendieron por fuera de la web). Si esos pedidos no se pagan, no vuelven a la venta.
   */
  unbackedReservations: number
  /**
   * Existencias del archivo por variante que cruzó, antes de restar lo apartado.
   * Sirve para recalcular el respaldo de las reservas; no se devuelve en la respuesta.
   */
  fileStockByVariant: Map<string, number>
}

export interface StockSyncPlanInput {
  items: readonly StockSyncItem[]
  variants: readonly StockSyncVariant[]
  /** Unidades apartadas por pedidos sin pagar, por id de variante. */
  reserved?: ReadonlyMap<string, number>
  /** Unidades pagadas por la web que el ERP aún no descuenta, por id de variante. */
  recentWebSales?: ReadonlyMap<string, number>
  /** Unidades que se guardan por talla como colchón. */
  safetyBuffer?: number
}

/** Existencias del archivo → entero no negativo (el ERP puede traer saldos negativos o decimales). */
export function normalizeFileStock(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.floor(value))
}

function normalizeSku(sku: string): string {
  return sku.trim()
}

/**
 * Une los SKU repetidos sumando sus cantidades: el ERP suele traer una fila por
 * bodega. El número de SKU repetidos se informa para poder revisarlo.
 */
export function mergeStockItems(items: readonly StockSyncItem[]): {
  bySku: Map<string, number>
  duplicatedSkus: number
} {
  const bySku = new Map<string, number>()
  const duplicated = new Set<string>()
  for (const item of items) {
    const sku = normalizeSku(item.sku)
    if (!sku) continue
    const stock = normalizeFileStock(item.stock)
    if (bySku.has(sku)) {
      duplicated.add(sku)
      bySku.set(sku, (bySku.get(sku) ?? 0) + stock)
    } else {
      bySku.set(sku, stock)
    }
  }
  return { bySku, duplicatedSkus: duplicated.size }
}

export function planStockSync(input: StockSyncPlanInput): StockSyncPlan {
  const { bySku, duplicatedSkus } = mergeStockItems(input.items)
  const buffer = Math.max(0, Math.floor(input.safetyBuffer ?? 0))

  // Cruce exacto primero; si no, sin distinguir mayúsculas, pero solo cuando
  // ese SKU en mayúsculas corresponde a una única talla de la tienda.
  const variantBySku = new Map<string, StockSyncVariant>()
  const variantsByUpper = new Map<string, StockSyncVariant[]>()
  for (const variant of input.variants) {
    const sku = normalizeSku(variant.sku)
    variantBySku.set(sku, variant)
    const upper = sku.toUpperCase()
    const list = variantsByUpper.get(upper)
    if (list) list.push(variant)
    else variantsByUpper.set(upper, [variant])
  }

  const fileStockByVariant = new Map<string, { variant: StockSyncVariant; stock: number }>()
  const notFound: string[] = []
  for (const [sku, stock] of bySku) {
    let variant = variantBySku.get(sku)
    if (!variant) {
      const candidates = variantsByUpper.get(sku.toUpperCase())
      if (candidates?.length === 1) variant = candidates[0]
    }
    if (!variant) {
      notFound.push(sku)
      continue
    }
    const previous = fileStockByVariant.get(variant.id)
    fileStockByVariant.set(variant.id, { variant, stock: (previous?.stock ?? 0) + stock })
  }

  const updates: StockSyncUpdate[] = []
  const heldBack = { reserved: 0, recentWebSales: 0, buffer: 0 }
  let unchanged = 0
  let wentToZero = 0
  let backInStock = 0
  let matchedWithStockBefore = 0
  let unbackedReservations = 0
  const fileStockById = new Map<string, number>()

  for (const { variant, stock: fileStock } of fileStockByVariant.values()) {
    fileStockById.set(variant.id, fileStock)
    let remaining = fileStock
    const reservedUnits = Math.max(0, input.reserved?.get(variant.id) ?? 0)
    const takeReserved = Math.min(remaining, reservedUnits)
    unbackedReservations += reservedUnits - takeReserved
    remaining -= takeReserved
    const takeSales = Math.min(remaining, Math.max(0, input.recentWebSales?.get(variant.id) ?? 0))
    remaining -= takeSales
    const takeBuffer = Math.min(remaining, buffer)
    remaining -= takeBuffer

    heldBack.reserved += takeReserved
    heldBack.recentWebSales += takeSales
    heldBack.buffer += takeBuffer

    if (variant.stock > 0) matchedWithStockBefore++
    if (remaining === variant.stock) {
      unchanged++
      continue
    }
    if (variant.stock > 0 && remaining === 0) wentToZero++
    if (variant.stock <= 0 && remaining > 0) backInStock++
    updates.push({
      variantId: variant.id,
      sku: variant.sku,
      stockBefore: variant.stock,
      stockAfter: remaining,
      warehouseStock: remaining + takeReserved,
    })
  }

  const notInFile = input.variants.filter((v) => v.stock > 0 && !fileStockByVariant.has(v.id)).map((v) => v.sku)

  return {
    received: input.items.length,
    uniqueSkus: bySku.size,
    duplicatedSkus,
    matched: fileStockByVariant.size,
    updates,
    unchanged,
    wentToZero,
    backInStock,
    notFoundCount: notFound.length,
    notFound: notFound.slice(0, STOCK_SYNC_SAMPLE_SIZE),
    notInFileCount: notInFile.length,
    notInFile: notInFile.slice(0, STOCK_SYNC_SAMPLE_SIZE),
    heldBack,
    matchedWithStockBefore,
    unbackedReservations,
    fileStockByVariant: fileStockById,
  }
}

/**
 * `true` si el plan dejaría en 0 una parte anormal del catálogo con stock:
 * casi siempre es un archivo incompleto o con la columna equivocada.
 */
export function isMassZeroDrop(plan: Pick<StockSyncPlan, "wentToZero" | "matchedWithStockBefore">): boolean {
  if (plan.wentToZero < STOCK_SYNC_MIN_ZERO_COUNT) return false
  if (plan.matchedWithStockBefore === 0) return false
  return plan.wentToZero / plan.matchedWithStockBefore > STOCK_SYNC_MAX_ZERO_SHARE
}
