/**
 * Respaldo de las reservas del checkout frente a las existencias de un archivo
 * (Mekano, Excel del importador o ERP). Funciones puras: no leen ni escriben la base.
 *
 * Un pedido sin pagar aparta unidades: bajan del stock web mientras el cliente paga.
 * Si después llega un archivo que dice que esas unidades ya no existen en bodega
 * (se vendieron en la tienda física), la reserva queda «sin respaldo». Al liberarla
 * (pago vencido, rechazado o abandonado) esas unidades NO deben volver a la venta:
 * si volvieran, la web ofrecería una talla que no existe.
 *
 * Regla: de lo apartado por variante, quedan respaldadas tantas unidades como diga
 * el archivo (`min(archivo, apartado)`); el resto queda sin respaldo, empezando por
 * los pedidos más nuevos (los más viejos llevan más tiempo pagando).
 */

/** Una línea de un pedido que tiene unidades apartadas. */
export interface ReservedLine {
  /** Id de la línea del pedido (`OrderItem.id`). */
  id: string
  variantId: string
  quantity: number
  /** Unidades de la línea que hoy están sin respaldo. */
  unbackedQuantity: number
  orderCreatedAt: Date
}

export interface ReservationBackingChange {
  id: string
  unbackedQuantity: number
}

export interface ReservationBackingPlan {
  /** Solo las líneas cuyo número de unidades sin respaldo cambia. */
  changes: ReservationBackingChange[]
  /** Unidades apartadas sin respaldo después de aplicar, en las variantes del archivo. */
  unbackedUnits: number
}

function toUnits(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
}

/**
 * Recalcula desde cero qué unidades apartadas tienen respaldo en el archivo.
 * Solo toca variantes que vienen en `fileStockByVariant`; las demás quedan igual.
 * Es idempotente: con el mismo archivo y las mismas reservas no cambia nada.
 */
export function planReservationBacking(
  lines: readonly ReservedLine[],
  fileStockByVariant: ReadonlyMap<string, number>
): ReservationBackingPlan {
  const byVariant = new Map<string, ReservedLine[]>()
  for (const line of lines) {
    if (!fileStockByVariant.has(line.variantId)) continue
    const list = byVariant.get(line.variantId)
    if (list) list.push(line)
    else byVariant.set(line.variantId, [line])
  }

  const changes: ReservationBackingChange[] = []
  let unbackedUnits = 0

  for (const [variantId, variantLines] of byVariant) {
    const reserved = variantLines.reduce((total, line) => total + toUnits(line.quantity), 0)
    const backed = Math.min(toUnits(fileStockByVariant.get(variantId) ?? 0), reserved)
    let missing = reserved - backed
    unbackedUnits += missing

    // Más nuevos primero; empate por id para que el resultado no dependa del orden de lectura.
    const newestFirst = [...variantLines].sort(
      (a, b) => b.orderCreatedAt.getTime() - a.orderCreatedAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
    )
    for (const line of newestFirst) {
      const unbacked = Math.min(toUnits(line.quantity), missing)
      missing -= unbacked
      if (unbacked !== line.unbackedQuantity) changes.push({ id: line.id, unbackedQuantity: unbacked })
    }
  }

  return { changes, unbackedUnits }
}

/**
 * Se pagó una línea con `units` unidades sin respaldo. Como las unidades de una
 * talla son iguales, la venta se queda con las que sí existían y el faltante pasa
 * a otras reservas de la misma talla (más nuevas primero). Así, si esas reservas
 * se liberan después, no devuelven una unidad que ya se vendió. `leftover` > 0 es
 * una venta de algo que el último archivo dio por agotado: hay que revisarla a mano.
 */
export function planBackingTransfer(
  units: number,
  others: ReadonlyArray<Omit<ReservedLine, "variantId">>
): { changes: ReservationBackingChange[]; leftover: number } {
  let pending = toUnits(units)
  const changes: ReservationBackingChange[] = []
  const newestFirst = [...others].sort(
    (a, b) => b.orderCreatedAt.getTime() - a.orderCreatedAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
  )
  for (const line of newestFirst) {
    if (pending <= 0) break
    const current = toUnits(line.unbackedQuantity)
    const room = toUnits(line.quantity) - current
    if (room <= 0) continue
    const moved = Math.min(room, pending)
    changes.push({ id: line.id, unbackedQuantity: current + moved })
    pending -= moved
  }
  return { changes, leftover: pending }
}

/** Unidades que vuelven a la venta al liberar la reserva de una línea: solo las respaldadas. */
export function unitsToReturn(line: { quantity: number; unbackedQuantity?: number | null }): number {
  const quantity = toUnits(line.quantity)
  return Math.max(0, quantity - Math.min(quantity, toUnits(line.unbackedQuantity ?? 0)))
}
