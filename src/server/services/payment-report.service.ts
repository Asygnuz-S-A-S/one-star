import "server-only"

import {
  findOrdersNeedingPaymentReview,
  groupOrdersByPaymentOutcome,
  groupPaymentFailureReasons,
} from "@/server/repositories/order.repository"

/**
 * Panel «Pagos por pasarela» de `/admin/analitica`: cuántos pedidos se pagaron,
 * se rechazaron o se quedaron sin pagar en cada pasarela, con qué motivo, y
 * qué cobros quedaron para revisar a mano. Solo lectura.
 */

const DAY_MS = 24 * 60 * 60 * 1000

/** Cuántos motivos y pedidos para revisar se muestran como máximo. */
export const PAYMENT_REPORT_LIMIT = 10

export interface PaymentGatewayRow {
  /** `null` = pedidos que no llegaron a elegir pasarela. */
  paymentMethod: string | null
  total: number
  approved: number
  /** Rechazados más fallidos: la pasarela dijo que no. */
  rejected: number
  /** Vencidos: nunca llegó confirmación. */
  expired: number
  /** Todavía sin respuesta de la pasarela. */
  pending: number
  /** Rechazados / total, en porcentaje con un decimal. `null` si no hay pedidos. */
  rejectionRate: number | null
}

export interface PaymentFailureReasonRow {
  paymentMethod: string | null
  /** `null` = la pasarela no mandó motivo o el pedido es anterior a la medición. */
  reason: string | null
  orders: number
}

export interface PaymentReviewRow {
  id: string
  status: string
  paymentMethod: string | null
  paymentReference: string | null
  reviewReason: string | null
  reviewAt: Date | null
  total: number
}

export interface PaymentOutcomeReport {
  failed: boolean
  since: Date
  gateways: PaymentGatewayRow[]
  totals: PaymentGatewayRow
  reasons: PaymentFailureReasonRow[]
  reviews: PaymentReviewRow[]
}

function rate(part: number, total: number): number | null {
  if (total <= 0) return null
  return Math.round((part / total) * 1000) / 10
}

function emptyRow(paymentMethod: string | null): PaymentGatewayRow {
  return { paymentMethod, total: 0, approved: 0, rejected: 0, expired: 0, pending: 0, rejectionRate: null }
}

function addOutcome(row: PaymentGatewayRow, paymentStatus: string, orders: number) {
  row.total += orders
  if (paymentStatus === "APPROVED") row.approved += orders
  else if (paymentStatus === "REJECTED" || paymentStatus === "FAILED") row.rejected += orders
  else if (paymentStatus === "EXPIRED") row.expired += orders
  else row.pending += orders
}

/** Agrupa los conteos por pasarela y calcula la tasa de rechazo de cada una. */
export function buildPaymentGatewayRows(
  outcomes: { paymentMethod: string | null; paymentStatus: string; orders: number }[],
): { gateways: PaymentGatewayRow[]; totals: PaymentGatewayRow } {
  const byMethod = new Map<string | null, PaymentGatewayRow>()
  const totals = emptyRow(null)

  for (const outcome of outcomes) {
    const key = outcome.paymentMethod ?? null
    const row = byMethod.get(key) ?? emptyRow(key)
    addOutcome(row, outcome.paymentStatus, outcome.orders)
    addOutcome(totals, outcome.paymentStatus, outcome.orders)
    byMethod.set(key, row)
  }

  const gateways = [...byMethod.values()]
    .map((row) => ({ ...row, rejectionRate: rate(row.rejected, row.total) }))
    .sort((a, b) => b.total - a.total)

  return { gateways, totals: { ...totals, rejectionRate: rate(totals.rejected, totals.total) } }
}

export async function getPaymentOutcomeReport(
  days: number,
  now: Date = new Date(),
): Promise<PaymentOutcomeReport> {
  const since = new Date(now.getTime() - days * DAY_MS)

  try {
    const [outcomes, reasons, reviews] = await Promise.all([
      groupOrdersByPaymentOutcome(since),
      groupPaymentFailureReasons(since),
      findOrdersNeedingPaymentReview(since, PAYMENT_REPORT_LIMIT),
    ])

    const { gateways, totals } = buildPaymentGatewayRows(outcomes)

    return {
      failed: false,
      since,
      gateways,
      totals,
      reasons: [...reasons].sort((a, b) => b.orders - a.orders).slice(0, PAYMENT_REPORT_LIMIT),
      reviews: reviews.map((order) => ({
        id: order.id,
        status: order.status,
        paymentMethod: order.paymentMethod,
        paymentReference: order.paymentReference,
        reviewReason: order.paymentReviewReason,
        reviewAt: order.paymentReviewAt,
        total: Number(order.total),
      })),
    }
  } catch (error) {
    console.error("[payment-report] No se pudo armar el reporte de pagos:", error)
    const { gateways, totals } = buildPaymentGatewayRows([])
    return { failed: true, since, gateways, totals, reasons: [], reviews: [] }
  }
}
