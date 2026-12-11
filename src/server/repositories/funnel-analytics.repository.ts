import "server-only"
import { Prisma } from "@prisma/client"
import { prisma } from "../db/prisma"

/**
 * Consultas del embudo completo de `/admin/analitica`. Todas son de solo lectura.
 *
 * El embudo se cuenta por PERSONAS (visitante = cookie `os_vid`), con el paso
 * más lejano al que llegó cada una dentro de la ventana:
 *
 *   1 vio un producto · 2 agregó a la bolsa · 3 fue a pagar (checkout con productos)
 *   4 creó el pedido · 5 abrió la pasarela · 6 compró (pago aprobado)
 *
 * Quien llegó a un paso cuenta también en los anteriores: quien compró por un
 * enlace directo de WhatsApp sin pasar por la ficha también «vio producto». Así
 * el embudo nunca sube de un paso al siguiente y cada caída es real.
 *
 * «Creó pedido» y «compró» salen también de la tabla `Order` (unida al visitante
 * por `Order.webVisitorId` = `WebVisitor.anonId`): es la fuente de verdad del
 * pago y cubre al que pagó y no volvió a la página de respuesta. La vista de esa
 * página (`PURCHASE`) no se usa porque también la ve quien tuvo el pago rechazado.
 */

export const FUNNEL_STEP_COUNT = 6

/** Paso al que llega cada tipo de evento. Los demás (vistas, búsquedas…) son 0. */
const STEP_BY_EVENT_SQL = Prisma.sql`
  CASE e."type"
    WHEN 'PRODUCT_VIEW' THEN 1
    WHEN 'ADD_TO_CART' THEN 2
    WHEN 'BEGIN_CHECKOUT' THEN 3
    WHEN 'ORDER_CREATED' THEN 4
    WHEN 'PAYMENT_ERROR' THEN 4
    WHEN 'PAYMENT_OPENED' THEN 5
    WHEN 'PAYMENT_RETURNED' THEN 5
    ELSE 0
  END`

/**
 * CTE `best(visitor_id, step)`: el paso más lejano de cada visitante activo en
 * la ventana. Une los eventos web con los pedidos creados y pagados.
 */
function bestStepCte(since: Date): Prisma.Sql {
  return Prisma.sql`
    reach AS (
      SELECT e."visitorId" AS visitor_id, max(${STEP_BY_EVENT_SQL}) AS step
      FROM "WebEvent" e
      WHERE e."occurredAt" >= ${since}
      GROUP BY e."visitorId"
      UNION ALL
      SELECT
        v."id" AS visitor_id,
        CASE WHEN o."paymentStatus" = 'APPROVED' AND o."paidAt" >= ${since} THEN 6 ELSE 4 END AS step
      FROM "Order" o
      INNER JOIN "WebVisitor" v ON v."anonId" = o."webVisitorId"
      WHERE o."createdAt" >= ${since}
         OR (o."paymentStatus" = 'APPROVED' AND o."paidAt" >= ${since})
    ),
    best AS (
      SELECT visitor_id, max(step) AS step FROM reach GROUP BY visitor_id
    )`
}

const STEP_COUNTS_SQL = Prisma.sql`
  count(*) AS visitors,
  count(*) FILTER (WHERE b.step >= 1) AS step_1,
  count(*) FILTER (WHERE b.step >= 2) AS step_2,
  count(*) FILTER (WHERE b.step >= 3) AS step_3,
  count(*) FILTER (WHERE b.step >= 4) AS step_4,
  count(*) FILTER (WHERE b.step >= 5) AS step_5,
  count(*) FILTER (WHERE b.step >= 6) AS step_6`

interface RawStepCounts {
  visitors: bigint
  step_1: bigint
  step_2: bigint
  step_3: bigint
  step_4: bigint
  step_5: bigint
  step_6: bigint
}

export interface FunnelStepCounts {
  /** Personas activas en la ventana (cualquier evento o pedido). */
  visitors: number
  /** Personas que llegaron al menos a cada paso, del 1 al 6. */
  steps: [number, number, number, number, number, number]
}

function toStepCounts(row: RawStepCounts | undefined): FunnelStepCounts {
  const n = (value: bigint | number | null | undefined) => Number(value ?? 0)
  return {
    visitors: n(row?.visitors),
    steps: [n(row?.step_1), n(row?.step_2), n(row?.step_3), n(row?.step_4), n(row?.step_5), n(row?.step_6)],
  }
}

/** Embudo completo de la ventana. */
export async function findFunnelSteps(since: Date): Promise<FunnelStepCounts> {
  const [row] = await prisma.$queryRaw<RawStepCounts[]>`
    WITH ${bestStepCte(since)}
    SELECT ${STEP_COUNTS_SQL}
    FROM best b
  `
  return toStepCounts(row)
}

export type FunnelDimension = "campaign" | "term" | "content"

/**
 * Columnas por dimensión. Son SQL fijo (nunca viene del usuario): la campaña se
 * agrupa con su fuente y medio; el conjunto (`utm_term`) y el anuncio
 * (`utm_content`) llevan la campaña al lado para saber de cuál son.
 */
const DIMENSION_SQL: Record<FunnelDimension, { select: Prisma.Sql; group: Prisma.Sql; filter: Prisma.Sql }> = {
  campaign: {
    select: Prisma.sql`
      NULLIF(trim(v."utmCampaign"), '') AS campaign,
      NULLIF(trim(v."utmSource"), '') AS source,
      NULLIF(trim(v."utmMedium"), '') AS medium,
      NULL::text AS term,
      NULL::text AS content`,
    group: Prisma.sql`1, 2, 3`,
    filter: Prisma.sql`NULLIF(trim(v."utmCampaign"), '') IS NOT NULL`,
  },
  term: {
    select: Prisma.sql`
      NULLIF(trim(v."utmCampaign"), '') AS campaign,
      NULL::text AS source,
      NULL::text AS medium,
      NULLIF(trim(v."utmTerm"), '') AS term,
      NULL::text AS content`,
    group: Prisma.sql`1, 4`,
    filter: Prisma.sql`NULLIF(trim(v."utmTerm"), '') IS NOT NULL`,
  },
  content: {
    select: Prisma.sql`
      NULLIF(trim(v."utmCampaign"), '') AS campaign,
      NULL::text AS source,
      NULL::text AS medium,
      NULLIF(trim(v."utmTerm"), '') AS term,
      NULLIF(trim(v."utmContent"), '') AS content`,
    group: Prisma.sql`1, 4, 5`,
    filter: Prisma.sql`NULLIF(trim(v."utmContent"), '') IS NOT NULL`,
  },
}

export interface FunnelBreakdownRow extends FunnelStepCounts {
  campaign: string | null
  source: string | null
  medium: string | null
  /** `utm_term`: el conjunto de anuncios (Meta lo llena con `{{adset.id}}`). */
  term: string | null
  /** `utm_content`: el anuncio (Meta lo llena con `{{ad.id}}`). */
  content: string | null
}

/**
 * El mismo embudo, partido por la UTM de primer toque del visitante: campaña,
 * conjunto (`utm_term`) o anuncio (`utm_content`).
 */
export async function findFunnelBreakdown(
  since: Date,
  dimension: FunnelDimension,
  limit: number,
): Promise<FunnelBreakdownRow[]> {
  const columns = DIMENSION_SQL[dimension]
  const rows = await prisma.$queryRaw<
    (RawStepCounts & {
      campaign: string | null
      source: string | null
      medium: string | null
      term: string | null
      content: string | null
    })[]
  >`
    WITH ${bestStepCte(since)}
    SELECT ${columns.select}, ${STEP_COUNTS_SQL}
    FROM best b
    INNER JOIN "WebVisitor" v ON v."id" = b.visitor_id
    WHERE ${columns.filter}
    GROUP BY ${columns.group}
    ORDER BY step_6 DESC, step_4 DESC, visitors DESC
    LIMIT ${limit}
  `

  return rows.map((row) => ({
    campaign: row.campaign,
    source: row.source,
    medium: row.medium,
    term: row.term,
    content: row.content,
    ...toStepCounts(row),
  }))
}

/**
 * Desde cuándo hay eventos explícitos del embudo. Antes de esa fecha nadie
 * medía «agregó a la bolsa» ni «fue a pagar»: el panel corta la ventana ahí
 * para no comparar pasos medidos con pasos que no existían.
 */
export async function findFirstFunnelEventAt(): Promise<Date | null> {
  const [row] = await prisma.$queryRaw<{ first_at: Date | null }[]>`
    SELECT LEAST(
      (SELECT min("occurredAt") FROM "WebEvent" WHERE "type" = 'ADD_TO_CART'),
      (SELECT min("occurredAt") FROM "WebEvent" WHERE "type" = 'BEGIN_CHECKOUT')
    ) AS first_at
  `
  return row?.first_at ?? null
}

export interface CartNotPurchasedRow {
  slug: string
  /** Personas que lo agregaron y no lo compraron. */
  people: number
  /** Unidades agregadas por esas personas. */
  units: number
}

/**
 * Productos más agregados a la bolsa por personas que no los compraron en la
 * ventana (pedido aprobado del mismo visitante que incluya el producto).
 */
export async function findAddedToCartNotPurchased(
  since: Date,
  limit: number,
): Promise<CartNotPurchasedRow[]> {
  const rows = await prisma.$queryRaw<{ slug: string; people: bigint; units: unknown }[]>`
    SELECT
      e."productSlug" AS slug,
      count(DISTINCT e."visitorId") AS people,
      sum(
        CASE WHEN jsonb_typeof(e."data"->'quantity') = 'number'
          THEN (e."data"->>'quantity')::numeric
          ELSE 1
        END
      ) AS units
    FROM "WebEvent" e
    WHERE e."type" = 'ADD_TO_CART'
      AND e."productSlug" IS NOT NULL
      AND e."occurredAt" >= ${since}
      AND NOT EXISTS (
        SELECT 1
        FROM "WebVisitor" v
        INNER JOIN "Order" o ON o."webVisitorId" = v."anonId"
        INNER JOIN "OrderItem" oi ON oi."orderId" = o."id"
        INNER JOIN "Product" p ON p."id" = oi."productId"
        WHERE v."id" = e."visitorId"
          AND o."paymentStatus" = 'APPROVED'
          AND o."paidAt" >= ${since}
          AND p."slug" = e."productSlug"
      )
    GROUP BY e."productSlug"
    ORDER BY people DESC, units DESC
    LIMIT ${limit}
  `
  return rows.map((row) => ({
    slug: row.slug,
    people: Number(row.people),
    units: Number(row.units ?? 0),
  }))
}

export interface PaymentErrorRow {
  reason: string
  provider: string
  events: number
  people: number
  lastAt: Date | null
  /** Mensaje técnico más reciente (ya limpio de datos personales). */
  lastDetail: string | null
}

/** Errores de pago agrupados por motivo. */
export async function findPaymentErrors(since: Date, limit: number): Promise<PaymentErrorRow[]> {
  const rows = await prisma.$queryRaw<
    {
      reason: string
      provider: string
      events: bigint
      people: bigint
      last_at: Date | null
      last_detail: string | null
    }[]
  >`
    SELECT
      COALESCE(e."data"->>'reason', 'desconocido') AS reason,
      COALESCE(e."data"->>'provider', 'epayco') AS provider,
      count(*) AS events,
      count(DISTINCT e."visitorId") AS people,
      max(e."occurredAt") AS last_at,
      (array_agg(e."data"->>'detail' ORDER BY e."occurredAt" DESC)
        FILTER (WHERE e."data"->>'detail' IS NOT NULL))[1] AS last_detail
    FROM "WebEvent" e
    WHERE e."type" = 'PAYMENT_ERROR' AND e."occurredAt" >= ${since}
    GROUP BY 1, 2
    ORDER BY events DESC
    LIMIT ${limit}
  `
  return rows.map((row) => ({
    reason: row.reason,
    provider: row.provider,
    events: Number(row.events),
    people: Number(row.people),
    lastAt: row.last_at,
    lastDetail: row.last_detail,
  }))
}

export interface PaymentReturnRow {
  status: string
  events: number
  people: number
}

/** Con qué estado vuelve la gente a la página de respuesta del pago. */
export async function findPaymentReturns(since: Date): Promise<PaymentReturnRow[]> {
  const rows = await prisma.$queryRaw<{ status: string; events: bigint; people: bigint }[]>`
    SELECT
      COALESCE(e."data"->>'status', 'unknown') AS status,
      count(*) AS events,
      count(DISTINCT e."visitorId") AS people
    FROM "WebEvent" e
    WHERE e."type" = 'PAYMENT_RETURNED' AND e."occurredAt" >= ${since}
    GROUP BY 1
    ORDER BY events DESC
  `
  return rows.map((row) => ({
    status: row.status,
    events: Number(row.events),
    people: Number(row.people),
  }))
}

export interface CheckoutWithoutOrderRow {
  /** `null` = sin campaña (directo, orgánico o enlace sin UTM). */
  campaign: string | null
  visitors: number
}

/**
 * Personas que abrieron el checkout con productos y no crearon pedido en la
 * ventana, por campaña. Son anónimas: solo se cuentan.
 */
export async function findCheckoutWithoutOrderByCampaign(
  since: Date,
  limit: number,
): Promise<CheckoutWithoutOrderRow[]> {
  const rows = await prisma.$queryRaw<{ campaign: string | null; visitors: bigint }[]>`
    SELECT
      NULLIF(trim(v."utmCampaign"), '') AS campaign,
      count(DISTINCT e."visitorId") AS visitors
    FROM "WebEvent" e
    INNER JOIN "WebVisitor" v ON v."id" = e."visitorId"
    WHERE e."type" = 'BEGIN_CHECKOUT'
      AND e."occurredAt" >= ${since}
      AND NOT EXISTS (
        SELECT 1 FROM "WebEvent" x
        WHERE x."visitorId" = e."visitorId"
          AND x."type" = 'ORDER_CREATED'
          AND x."occurredAt" >= ${since}
      )
      AND NOT EXISTS (
        SELECT 1 FROM "Order" o
        WHERE o."webVisitorId" = v."anonId"
          AND o."createdAt" >= ${since}
      )
    GROUP BY 1
    ORDER BY visitors DESC
    LIMIT ${limit}
  `
  return rows.map((row) => ({ campaign: row.campaign, visitors: Number(row.visitors) }))
}
