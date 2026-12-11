import "server-only"
import {
  PAYMENT_ERROR_LABELS,
  PAYMENT_RETURN_LABELS,
  type PaymentErrorReason,
  type PaymentReturnStatus,
} from "@/lib/analytics/funnel-events"
import {
  findAddedToCartNotPurchased,
  findFirstFunnelEventAt,
  findFunnelBreakdown,
  findFunnelSteps,
  findPaymentErrors,
  findPaymentReturns,
  type CartNotPurchasedRow,
  type FunnelBreakdownRow,
  type FunnelStepCounts,
} from "../repositories/funnel-analytics.repository"

/**
 * Embudo completo de `/admin/analitica`: de ver un producto a pagar, por
 * personas distintas, con la caída de cada paso. También partido por campaña,
 * conjunto (`utm_term`) y anuncio (`utm_content`), los productos que se quedan
 * en la bolsa y los errores de la pasarela.
 */

export const FUNNEL_STEPS = [
  { key: "viewed", label: "Vieron producto" },
  { key: "added", label: "Agregaron al carrito" },
  { key: "checkout", label: "Fueron a pagar" },
  { key: "order", label: "Crearon pedido" },
  { key: "payment", label: "Abrieron el pago" },
  { key: "purchased", label: "Compraron" },
] as const

export type FunnelStepKey = (typeof FUNNEL_STEPS)[number]["key"]

export interface FunnelStepView {
  key: FunnelStepKey
  label: string
  people: number
  /** % del paso anterior que llegó a este. `null` en el primer paso. */
  fromPrevious: number | null
  /** % del paso anterior que se perdió aquí. `null` en el primer paso. */
  drop: number | null
  /** % de quienes vieron producto que llegó a este paso. */
  fromFirst: number
}

export interface FunnelBreakdownView {
  key: string
  campaign: string | null
  source: string | null
  medium: string | null
  term: string | null
  content: string | null
  visitors: number
  steps: FunnelStepView[]
}

export interface PaymentErrorView {
  reason: string
  label: string
  provider: string
  events: number
  people: number
  lastAt: Date | null
  lastDetail: string | null
}

export interface PaymentReturnView {
  status: string
  label: string
  events: number
  people: number
}

export interface FunnelReport {
  /** No se pudo armar: el resto del panel sigue funcionando. */
  failed: boolean
  /** Inicio efectivo del embudo (la ventana, o desde que se mide si es más reciente). */
  since: Date
  /** Desde cuándo existen los eventos explícitos. `null` = todavía no llega ninguno. */
  measuredSince: Date | null
  /** La ventana empezaba antes de que se midiera: se recortó a `measuredSince`. */
  clamped: boolean
  visitors: number
  steps: FunnelStepView[]
  byCampaign: FunnelBreakdownView[]
  byTerm: FunnelBreakdownView[]
  byContent: FunnelBreakdownView[]
  cartNotPurchased: CartNotPurchasedRow[]
  /** Errores de pago de los últimos {@link PAYMENT_ERRORS_DAYS} días, por motivo. */
  paymentErrors: PaymentErrorView[]
  paymentReturns: PaymentReturnView[]
}

/** Los errores de pago se miran siempre en la última semana, sin importar la ventana. */
export const PAYMENT_ERRORS_DAYS = 7
const BREAKDOWN_LIMIT = 25
const DAY_MS = 24 * 60 * 60 * 1000

function percentage(part: number, total: number): number {
  if (total <= 0) return 0
  return Math.round((part / total) * 1000) / 10
}

/** Convierte los conteos por paso en filas con su conversión y su caída. */
export function buildFunnelSteps(counts: Pick<FunnelStepCounts, "steps">): FunnelStepView[] {
  const first = counts.steps[0] ?? 0
  return FUNNEL_STEPS.map((step, index) => {
    const people = counts.steps[index] ?? 0
    if (index === 0) {
      return { key: step.key, label: step.label, people, fromPrevious: null, drop: null, fromFirst: first > 0 ? 100 : 0 }
    }
    const previous = counts.steps[index - 1] ?? 0
    const fromPrevious = percentage(people, previous)
    return {
      key: step.key,
      label: step.label,
      people,
      fromPrevious,
      drop: previous > 0 ? Math.round((100 - fromPrevious) * 10) / 10 : 0,
      fromFirst: percentage(people, first),
    }
  })
}

function breakdownView(row: FunnelBreakdownRow): FunnelBreakdownView {
  return {
    key: [row.campaign, row.source, row.medium, row.term, row.content].map((part) => part ?? "").join("|"),
    campaign: row.campaign,
    source: row.source,
    medium: row.medium,
    term: row.term,
    content: row.content,
    visitors: row.visitors,
    steps: buildFunnelSteps(row),
  }
}

/**
 * Inicio efectivo: si los eventos explícitos empezaron dentro de la ventana, el
 * embudo arranca ahí. Antes nadie medía «agregó a la bolsa» ni «fue a pagar» y
 * esos pasos saldrían en cero, como si nadie lo hubiera hecho.
 */
export function resolveFunnelSince(
  windowSince: Date,
  measuredSince: Date | null,
): { since: Date; clamped: boolean } {
  if (measuredSince && measuredSince.getTime() > windowSince.getTime()) {
    return { since: measuredSince, clamped: true }
  }
  return { since: windowSince, clamped: false }
}

function emptyReport(since: Date, failed: boolean): FunnelReport {
  return {
    failed,
    since,
    measuredSince: null,
    clamped: false,
    visitors: 0,
    steps: buildFunnelSteps({ steps: [0, 0, 0, 0, 0, 0] }),
    byCampaign: [],
    byTerm: [],
    byContent: [],
    cartNotPurchased: [],
    paymentErrors: [],
    paymentReturns: [],
  }
}

export async function getFunnelReport(days: number, now: Date = new Date()): Promise<FunnelReport> {
  const windowSince = new Date(now.getTime() - days * DAY_MS)
  const errorsSince = new Date(now.getTime() - PAYMENT_ERRORS_DAYS * DAY_MS)

  try {
    const measuredSince = await findFirstFunnelEventAt()
    const { since, clamped } = resolveFunnelSince(windowSince, measuredSince)

    const [totals, byCampaign, byTerm, byContent, cartNotPurchased, paymentErrors, paymentReturns] =
      await Promise.all([
        findFunnelSteps(since),
        findFunnelBreakdown(since, "campaign", BREAKDOWN_LIMIT),
        findFunnelBreakdown(since, "term", BREAKDOWN_LIMIT),
        findFunnelBreakdown(since, "content", BREAKDOWN_LIMIT),
        findAddedToCartNotPurchased(since, 10),
        findPaymentErrors(errorsSince, 20),
        findPaymentReturns(since),
      ])

    return {
      failed: false,
      since,
      measuredSince,
      clamped,
      visitors: totals.visitors,
      steps: buildFunnelSteps(totals),
      byCampaign: byCampaign.map(breakdownView),
      byTerm: byTerm.map(breakdownView),
      byContent: byContent.map(breakdownView),
      cartNotPurchased,
      paymentErrors: paymentErrors.map((row) => ({
        ...row,
        label: PAYMENT_ERROR_LABELS[row.reason as PaymentErrorReason] ?? row.reason,
      })),
      paymentReturns: paymentReturns.map((row) => ({
        ...row,
        label: PAYMENT_RETURN_LABELS[row.status as PaymentReturnStatus] ?? row.status,
      })),
    }
  } catch (error: unknown) {
    console.error("[analitica] No se pudo armar el embudo:", error)
    return emptyReport(windowSince, true)
  }
}
