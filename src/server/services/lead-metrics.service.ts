import "server-only"
import type { LeadStage } from "@prisma/client"
import { z } from "zod"
import {
  findBotSummary,
  findCampaignPerformance,
  findHandoffReasons,
  findHandoffResolutionStats,
  findPendingHumanHandoffs,
  findStageCounts,
  type BotSummaryRow,
} from "../repositories/lead-metrics.repository"

/**
 * Servicio de métricas del bot de WhatsApp (`/admin/bot`).
 * Orquesta las consultas agregadas en paralelo y calcula porcentajes,
 * embudo por etapa, rendimiento por campaña y tiempos de espera/resolución.
 */

export const BOT_METRICS_WINDOWS = [7, 30, 90] as const
export type BotMetricsWindow = (typeof BOT_METRICS_WINDOWS)[number]
export const DEFAULT_BOT_METRICS_WINDOW: BotMetricsWindow = 30

const botMetricsWindowSchema = z.union([z.literal(7), z.literal(30), z.literal(90)])

/** Normaliza el parámetro `?dias=` de la URL; cualquier valor inválido cae al default (30). */
export function parseBotMetricsWindow(raw: string | undefined | null): BotMetricsWindow {
  if (raw === undefined || raw === null) return DEFAULT_BOT_METRICS_WINDOW
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return DEFAULT_BOT_METRICS_WINDOW
  const parsed = botMetricsWindowSchema.safeParse(Number(trimmed))
  return parsed.success ? parsed.data : DEFAULT_BOT_METRICS_WINDOW
}

/** Orden exacto del enum `LeadStage` en `prisma/schema.prisma`. */
export const LEAD_STAGE_ENUM_ORDER: readonly LeadStage[] = [
  "NUEVO",
  "INTERESADO",
  "CARRITO",
  "CHECKOUT",
  "COMPRO",
  "ABANDONO",
] as const

export const LEAD_STAGE_LABELS: Record<LeadStage, string> = {
  NUEVO: "Nuevo",
  INTERESADO: "Interesado",
  CARRITO: "Carrito",
  CHECKOUT: "Checkout",
  COMPRO: "Compró",
  ABANDONO: "Abandono",
}

export const SIN_CAMPANA_LABEL = "Sin campaña"
export const SIN_MOTIVO_LABEL = "Sin motivo registrado"

function percentage(part: number, total: number): number {
  if (total <= 0) return 0
  return Math.round((part / total) * 1000) / 10
}

/** Formatea una duración en segundos de forma legible en español (ej. "14 min", "2 h 15 min"). */
export function formatDurationSpanish(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return null
  const totalSeconds = Math.round(seconds)
  if (totalSeconds < 60) return totalSeconds === 0 ? "< 1 min" : `${totalSeconds} seg`

  const totalMinutes = Math.floor(totalSeconds / 60)
  if (totalMinutes < 60) return `${totalMinutes} min`

  const totalHours = Math.floor(totalMinutes / 60)
  const remMinutes = totalMinutes % 60
  if (totalHours < 24) {
    return remMinutes > 0 ? `${totalHours} h ${remMinutes} min` : `${totalHours} h`
  }

  const days = Math.floor(totalHours / 24)
  const remHours = totalHours % 24
  return remHours > 0 ? `${days} d ${remHours} h` : `${days} d`
}

export interface BotMetricsSummary extends BotSummaryRow {
  /** % de conversaciones activas que vienen de anuncio Click-to-WhatsApp (`ctwaClid`). */
  adsShare: number
  /** % de conversaciones activas con al menos un pedido pagado (`APPROVED`). */
  conversionRate: number
}

export interface BotStageFunnelStep {
  stage: LeadStage
  label: string
  count: number
  shareOfTotal: number
  /**
   * Porcentaje de caída respecto a la etapa anterior en el orden del enum.
   * `null` para la primera etapa o cuando la etapa anterior está en 0.
   * Un valor negativo indica más conversaciones acumuladas en esta etapa que en la anterior.
   */
  dropOffFromPrevious: number | null
}

export interface BotCampaignPerformance {
  campaign: string
  hasCampaign: boolean
  conversations: number
  requestedHuman: number
  humanRequestRate: number
  paidOrders: number
  convertingConversations: number
  revenue: number
  conversionRate: number
}

export interface BotHandoffReason {
  reason: string
  hasReason: boolean
  count: number
  share: number
}

export interface BotPendingHumanHandoff {
  id: string
  /** Null cuando el cliente llegó sin número (solo con su ID de usuario de WhatsApp). */
  waPhone: string | null
  waUserId: string | null
  name: string
  stage: LeadStage
  stageLabel: string
  handoffReason: string | null
  handoffAt: string | null
  waitingSince: string
  waitingSeconds: number
  waitingLabel: string
  botPaused: boolean
  utmCampaign: string | null
}

export interface BotHandoffResolutionStats {
  avgResolutionSeconds: number | null
  avgResolutionLabel: string | null
  resolvedCount: number
}

export interface BotMetricsDashboard {
  days: BotMetricsWindow
  summary: BotMetricsSummary
  stageFunnel: BotStageFunnelStep[]
  campaigns: BotCampaignPerformance[]
  handoffReasons: BotHandoffReason[]
  pendingHandoffs: BotPendingHumanHandoff[]
  resolution: BotHandoffResolutionStats
}

/**
 * Arma el tablero completo de métricas del bot de WhatsApp.
 * Todas las consultas pesadas corren en paralelo dentro de un solo `Promise.all`.
 */
export async function getBotMetricsDashboard(
  days: BotMetricsWindow = DEFAULT_BOT_METRICS_WINDOW,
  now: Date = new Date(),
): Promise<BotMetricsDashboard> {
  const [
    summaryRow,
    stageRows,
    campaignRows,
    reasonRows,
    pendingRows,
    resolutionRow,
  ] = await Promise.all([
    findBotSummary(days),
    findStageCounts(days),
    findCampaignPerformance(days, 30),
    findHandoffReasons(days, 15),
    findPendingHumanHandoffs(50),
    findHandoffResolutionStats(days),
  ])

  const stageMap = new Map<LeadStage, number>()
  for (const row of stageRows) {
    stageMap.set(row.stage, row.count)
  }

  const totalInFunnel = LEAD_STAGE_ENUM_ORDER.reduce(
    (acc, stage) => acc + (stageMap.get(stage) ?? 0),
    0,
  )

  const stageFunnel: BotStageFunnelStep[] = LEAD_STAGE_ENUM_ORDER.map((stage, index) => {
    const count = stageMap.get(stage) ?? 0
    let dropOffFromPrevious: number | null = null
    if (index > 0) {
      const prevCount = stageMap.get(LEAD_STAGE_ENUM_ORDER[index - 1]) ?? 0
      if (prevCount > 0) {
        dropOffFromPrevious = Math.round(((prevCount - count) / prevCount) * 1000) / 10
      }
    }
    return {
      stage,
      label: LEAD_STAGE_LABELS[stage],
      count,
      shareOfTotal: percentage(count, totalInFunnel),
      dropOffFromPrevious,
    }
  })

  const campaigns: BotCampaignPerformance[] = campaignRows.map((row) => ({
    campaign: row.campaign ?? SIN_CAMPANA_LABEL,
    hasCampaign: row.campaign !== null,
    conversations: row.conversations,
    requestedHuman: row.requestedHuman,
    humanRequestRate: percentage(row.requestedHuman, row.conversations),
    paidOrders: row.paidOrders,
    convertingConversations: row.convertingConversations,
    revenue: row.revenue,
    conversionRate: percentage(row.convertingConversations, row.conversations),
  }))

  const totalReasons = reasonRows.reduce((acc, row) => acc + row.count, 0)
  const handoffReasons: BotHandoffReason[] = reasonRows.map((row) => ({
    reason: row.reason ?? SIN_MOTIVO_LABEL,
    hasReason: row.reason !== null,
    count: row.count,
    share: percentage(row.count, totalReasons),
  }))

  const nowMs = now.getTime()
  const pendingHandoffs: BotPendingHumanHandoff[] = pendingRows.map((row) => {
    const waitingSeconds = Math.max(0, Math.round((nowMs - row.waitingSince.getTime()) / 1000))
    return {
      id: row.id,
      waPhone: row.waPhone,
      waUserId: row.waUserId,
      name: row.name ?? "Prospecto WhatsApp",
      stage: row.stage,
      stageLabel: LEAD_STAGE_LABELS[row.stage] ?? String(row.stage),
      handoffReason: row.handoffReason,
      handoffAt: row.handoffAt ? row.handoffAt.toISOString() : null,
      waitingSince: row.waitingSince.toISOString(),
      waitingSeconds,
      waitingLabel: formatDurationSpanish(waitingSeconds) ?? "< 1 min",
      botPaused: row.botPaused,
      utmCampaign: row.utmCampaign,
    }
  })

  return {
    days,
    summary: {
      ...summaryRow,
      adsShare: percentage(summaryRow.fromAds, summaryRow.activeConversations),
      conversionRate: percentage(summaryRow.convertingLeadsCount, summaryRow.activeConversations),
    },
    stageFunnel,
    campaigns,
    handoffReasons,
    pendingHandoffs,
    resolution: {
      avgResolutionSeconds: resolutionRow.avgResolutionSeconds,
      avgResolutionLabel: formatDurationSpanish(resolutionRow.avgResolutionSeconds),
      resolvedCount: resolutionRow.resolvedCount,
    },
  }
}
