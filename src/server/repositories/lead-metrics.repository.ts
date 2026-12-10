import "server-only"
import type { LeadStage } from "@prisma/client"
import { prisma } from "../db/prisma"

/**
 * Consultas agregadas de solo lectura para el panel del bot de WhatsApp (`/admin/bot`).
 * Todo sale de las tablas existentes: `Lead`, `LeadEvent` y `Order`.
 */

function sinceDate(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000)
}

export interface BotSummaryRow {
  newConversations: number
  activeConversations: number
  fromAds: number
  requestedHuman: number
  pendingHumanNow: number
  botPausedCount: number
  optedOutCount: number
  paidOrdersCount: number
  paidRevenue: number
  convertingLeadsCount: number
}

/**
 * Totales principales del bot dentro de la ventana elegida.
 * Los ingresos y pedidos solo cuentan ventas reales: `paymentStatus = APPROVED`
 * y `status <> CANCELLED` con `leadId` no nulo.
 */
export async function findBotSummary(days: number): Promise<BotSummaryRow> {
  const since = sinceDate(days)
  const [row] = await prisma.$queryRaw<
    {
      new_conversations: bigint
      active_conversations: bigint
      from_ads: bigint
      requested_human: bigint
      pending_human_now: bigint
      bot_paused_count: bigint
      opted_out_count: bigint
      paid_orders_count: bigint
      paid_revenue: string | number | null
      converting_leads_count: bigint
    }[]
  >`
    WITH handoff_requested_leads AS (
      SELECT DISTINCT "leadId"
      FROM "LeadEvent"
      WHERE "type" = 'HANDOFF_REQUESTED'
        AND "createdAt" >= ${since}
    ),
    lead_stats AS (
      SELECT
        count(*) FILTER (WHERE l."createdAt" >= ${since}) AS new_conversations,
        count(*) FILTER (
          WHERE l."lastInteractionAt" >= ${since} OR l."createdAt" >= ${since}
        ) AS active_conversations,
        count(*) FILTER (
          WHERE (l."lastInteractionAt" >= ${since} OR l."createdAt" >= ${since})
            AND NULLIF(trim(l."ctwaClid"), '') IS NOT NULL
        ) AS from_ads,
        count(*) FILTER (
          WHERE (
            l."needsHuman" = true
            AND COALESCE(l."handoffAt", l."lastInteractionAt") >= ${since}
          ) OR hr."leadId" IS NOT NULL
        ) AS requested_human,
        count(*) FILTER (
          WHERE l."needsHuman" = true
            AND NOT EXISTS (
              SELECT 1
              FROM "LeadEvent" r
              WHERE r."leadId" = l."id"
                AND r."type" = 'HANDOFF_RESOLVED'
                AND r."createdAt" >= COALESCE(l."handoffAt", l."updatedAt", l."createdAt")
            )
        ) AS pending_human_now,
        count(*) FILTER (
          WHERE l."botPaused" = true
            AND COALESCE(l."botPausedAt", l."lastInteractionAt") >= ${since}
        ) AS bot_paused_count,
        count(*) FILTER (
          WHERE l."optedOut" = true
            AND COALESCE(l."optedOutAt", l."lastInteractionAt") >= ${since}
        ) AS opted_out_count
      FROM "Lead" l
      LEFT JOIN handoff_requested_leads hr ON hr."leadId" = l."id"
    ),
    order_stats AS (
      SELECT
        count(*) AS paid_orders_count,
        COALESCE(SUM(o."total"), 0) AS paid_revenue,
        count(DISTINCT o."leadId") AS converting_leads_count
      FROM "Order" o
      WHERE o."leadId" IS NOT NULL
        AND o."paymentStatus" = 'APPROVED'
        AND o."status" <> 'CANCELLED'
        AND COALESCE(o."paidAt", o."createdAt") >= ${since}
    )
    SELECT
      ls.new_conversations,
      ls.active_conversations,
      ls.from_ads,
      ls.requested_human,
      ls.pending_human_now,
      ls.bot_paused_count,
      ls.opted_out_count,
      os.paid_orders_count,
      os.paid_revenue,
      os.converting_leads_count
    FROM lead_stats ls
    CROSS JOIN order_stats os
  `

  return {
    newConversations: Number(row?.new_conversations ?? 0),
    activeConversations: Number(row?.active_conversations ?? 0),
    fromAds: Number(row?.from_ads ?? 0),
    requestedHuman: Number(row?.requested_human ?? 0),
    pendingHumanNow: Number(row?.pending_human_now ?? 0),
    botPausedCount: Number(row?.bot_paused_count ?? 0),
    optedOutCount: Number(row?.opted_out_count ?? 0),
    paidOrdersCount: Number(row?.paid_orders_count ?? 0),
    paidRevenue: Number(row?.paid_revenue ?? 0),
    convertingLeadsCount: Number(row?.converting_leads_count ?? 0),
  }
}

export interface StageCountRow {
  stage: LeadStage
  count: number
}

/** Conteo de conversaciones activas dentro de la ventana agrupadas por etapa `LeadStage`. */
export async function findStageCounts(days: number): Promise<StageCountRow[]> {
  const since = sinceDate(days)
  const rows = await prisma.$queryRaw<{ stage: LeadStage; total: bigint }[]>`
    SELECT
      "stage"::text AS stage,
      count(*) AS total
    FROM "Lead"
    WHERE "lastInteractionAt" >= ${since} OR "createdAt" >= ${since}
    GROUP BY "stage"
  `

  return rows.map((row) => ({
    stage: row.stage,
    count: Number(row.total),
  }))
}

export interface BotCampaignRow {
  campaign: string | null
  conversations: number
  requestedHuman: number
  paidOrders: number
  convertingConversations: number
  revenue: number
}

/**
 * Rendimiento por `Lead.utmCampaign` dentro de la ventana.
 * Incluye las conversaciones sin campaña (`campaign = null`) para no descartar volumen ni ingresos.
 */
export async function findCampaignPerformance(
  days: number,
  limit = 30,
): Promise<BotCampaignRow[]> {
  const since = sinceDate(days)
  const rows = await prisma.$queryRaw<
    {
      campaign: string | null
      conversations: bigint
      requested_human: bigint
      paid_orders: bigint
      converting_conversations: bigint
      revenue: string | number | null
    }[]
  >`
    WITH handoff_leads AS (
      SELECT DISTINCT "leadId"
      FROM "LeadEvent"
      WHERE "type" = 'HANDOFF_REQUESTED'
        AND "createdAt" >= ${since}
    ),
    paid_orders_by_lead AS (
      SELECT
        o."leadId",
        count(*) AS orders_count,
        COALESCE(SUM(o."total"), 0) AS revenue
      FROM "Order" o
      WHERE o."leadId" IS NOT NULL
        AND o."paymentStatus" = 'APPROVED'
        AND o."status" <> 'CANCELLED'
        AND COALESCE(o."paidAt", o."createdAt") >= ${since}
      GROUP BY o."leadId"
    ),
    window_leads AS (
      SELECT
        l."id",
        NULLIF(trim(l."utmCampaign"), '') AS campaign,
        (
          (l."needsHuman" = true AND COALESCE(l."handoffAt", l."lastInteractionAt") >= ${since})
          OR hl."leadId" IS NOT NULL
        ) AS requested_human,
        COALESCE(po.orders_count, 0) AS orders_count,
        COALESCE(po.revenue, 0) AS revenue
      FROM "Lead" l
      LEFT JOIN handoff_leads hl ON hl."leadId" = l."id"
      LEFT JOIN paid_orders_by_lead po ON po."leadId" = l."id"
      WHERE l."lastInteractionAt" >= ${since}
         OR l."createdAt" >= ${since}
         OR po."leadId" IS NOT NULL
    )
    SELECT
      campaign,
      count(*) AS conversations,
      count(*) FILTER (WHERE requested_human) AS requested_human,
      COALESCE(SUM(orders_count), 0) AS paid_orders,
      count(*) FILTER (WHERE orders_count > 0) AS converting_conversations,
      COALESCE(SUM(revenue), 0) AS revenue
    FROM window_leads
    GROUP BY campaign
    ORDER BY revenue DESC, paid_orders DESC, conversations DESC
    LIMIT ${limit}
  `

  return rows.map((row) => ({
    campaign: row.campaign,
    conversations: Number(row.conversations),
    requestedHuman: Number(row.requested_human),
    paidOrders: Number(row.paid_orders),
    convertingConversations: Number(row.converting_conversations),
    revenue: Number(row.revenue ?? 0),
  }))
}

export interface HandoffReasonRow {
  reason: string | null
  count: number
}

/**
 * Motivos de escalamiento a humano en la ventana.
 * Consulta los eventos `HANDOFF_REQUESTED` (que persisten el motivo incluso después de resolver)
 * y complementa con `Lead.handoffReason` para registros sin evento asociado.
 */
export async function findHandoffReasons(days: number, limit = 15): Promise<HandoffReasonRow[]> {
  const since = sinceDate(days)
  const rows = await prisma.$queryRaw<{ reason: string | null; total: bigint }[]>`
    WITH handoff_records AS (
      SELECT
        NULLIF(trim(e."metadata"->>'handoffReason'), '') AS reason
      FROM "LeadEvent" e
      WHERE e."type" = 'HANDOFF_REQUESTED'
        AND e."createdAt" >= ${since}
      UNION ALL
      SELECT
        NULLIF(trim(l."handoffReason"), '') AS reason
      FROM "Lead" l
      WHERE l."handoffReason" IS NOT NULL
        AND trim(l."handoffReason") <> ''
        AND COALESCE(l."handoffAt", l."lastInteractionAt") >= ${since}
        AND NOT EXISTS (
          SELECT 1
          FROM "LeadEvent" e
          WHERE e."leadId" = l."id"
            AND e."type" = 'HANDOFF_REQUESTED'
            AND e."createdAt" >= ${since}
        )
    )
    SELECT
      reason,
      count(*) AS total
    FROM handoff_records
    GROUP BY reason
    ORDER BY total DESC, reason ASC NULLS LAST
    LIMIT ${limit}
  `

  return rows.map((row) => ({
    reason: row.reason,
    count: Number(row.total),
  }))
}

export interface PendingHumanHandoffRow {
  id: string
  /** Null cuando el cliente llegó sin número (solo con su ID de usuario de WhatsApp). */
  waPhone: string | null
  waUserId: string | null
  name: string | null
  stage: LeadStage
  handoffReason: string | null
  handoffAt: Date | null
  waitingSince: Date
  botPaused: boolean
  utmCampaign: string | null
}

/**
 * Conversaciones esperando respuesta humana ahora mismo (`needsHuman = true` sin evento
 * `HANDOFF_RESOLVED` posterior), ordenadas desde la que más tiempo lleva esperando.
 */
export async function findPendingHumanHandoffs(limit = 50): Promise<PendingHumanHandoffRow[]> {
  const rows = await prisma.$queryRaw<
    {
      id: string
      wa_phone: string | null
      wa_user_id: string | null
      name: string | null
      stage: LeadStage
      handoff_reason: string | null
      handoff_at: Date | null
      waiting_since: Date
      bot_paused: boolean
      utm_campaign: string | null
    }[]
  >`
    SELECT
      l."id",
      l."waPhone" AS wa_phone,
      l."waUserId" AS wa_user_id,
      NULLIF(trim(l."name"), '') AS name,
      l."stage"::text AS stage,
      NULLIF(trim(l."handoffReason"), '') AS handoff_reason,
      l."handoffAt" AS handoff_at,
      COALESCE(l."handoffAt", l."updatedAt", l."createdAt") AS waiting_since,
      l."botPaused" AS bot_paused,
      NULLIF(trim(l."utmCampaign"), '') AS utm_campaign
    FROM "Lead" l
    WHERE l."needsHuman" = true
      AND NOT EXISTS (
        SELECT 1
        FROM "LeadEvent" e
        WHERE e."leadId" = l."id"
          AND e."type" = 'HANDOFF_RESOLVED'
          AND e."createdAt" >= COALESCE(l."handoffAt", l."updatedAt", l."createdAt")
      )
    ORDER BY COALESCE(l."handoffAt", l."updatedAt", l."createdAt") ASC
    LIMIT ${limit}
  `

  return rows.map((row) => ({
    id: row.id,
    waPhone: row.wa_phone,
    waUserId: row.wa_user_id,
    name: row.name,
    stage: row.stage,
    handoffReason: row.handoff_reason,
    handoffAt: row.handoff_at,
    waitingSince: row.waiting_since,
    botPaused: Boolean(row.bot_paused),
    utmCampaign: row.utm_campaign,
  }))
}

export interface HandoffResolutionRow {
  avgResolutionSeconds: number | null
  resolvedCount: number
}

/**
 * Tiempo promedio entre la solicitud de humano y el evento `HANDOFF_RESOLVED`.
 * Usa el último `HANDOFF_REQUESTED` anterior a la resolución (porque al resolver
 * `Lead.handoffAt` se limpia a null) y cae a `Lead.handoffAt` si existiera sin evento previo.
 */
export async function findHandoffResolutionStats(days: number): Promise<HandoffResolutionRow> {
  const since = sinceDate(days)
  const [row] = await prisma.$queryRaw<
    { avg_seconds: string | number | null; resolved_count: bigint }[]
  >`
    WITH resolved_pairs AS (
      SELECT
        r."createdAt" AS resolved_at,
        COALESCE(
          (
            SELECT req."createdAt"
            FROM "LeadEvent" req
            WHERE req."leadId" = r."leadId"
              AND req."type" = 'HANDOFF_REQUESTED'
              AND req."createdAt" <= r."createdAt"
            ORDER BY req."createdAt" DESC
            LIMIT 1
          ),
          CASE
            WHEN l."handoffAt" IS NOT NULL AND l."handoffAt" <= r."createdAt"
            THEN l."handoffAt"
            ELSE NULL
          END
        ) AS requested_at
      FROM "LeadEvent" r
      INNER JOIN "Lead" l ON l."id" = r."leadId"
      WHERE r."type" = 'HANDOFF_RESOLVED'
        AND r."createdAt" >= ${since}
    )
    SELECT
      AVG(EXTRACT(EPOCH FROM (resolved_at - requested_at))) AS avg_seconds,
      count(requested_at) AS resolved_count
    FROM resolved_pairs
    WHERE requested_at IS NOT NULL
  `

  const resolvedCount = Number(row?.resolved_count ?? 0)
  const rawAvg = row?.avg_seconds
  const parsedAvg = rawAvg === null || rawAvg === undefined ? null : Number(rawAvg)

  return {
    avgResolutionSeconds:
      resolvedCount > 0 && parsedAvg !== null && Number.isFinite(parsedAvg)
        ? Math.max(0, Math.round(parsedAvg))
        : null,
    resolvedCount,
  }
}
