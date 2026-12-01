import "server-only"

import { campaignWindow, dateOnlyToUtc } from "@/lib/analytics/campaign-window"
import {
  deleteStaleAdSpend,
  findLatestAdSpendSync,
  sumAdSpendByCampaign,
  upsertAdSpendDays,
  type CampaignSpendRow,
} from "@/server/repositories/ad-spend.repository"
import {
  fetchCampaignInsights,
  type MetaInsightsFailureReason,
} from "@/server/services/meta-insights.service"
import { getMetaMarketingCredentials } from "@/server/services/store-settings.service"

/** Por defecto se re-bajan 30 días: cubre la ventana más larga del panel y los reajustes de Meta. */
export const DEFAULT_AD_SPEND_SYNC_DAYS = 30
export const MAX_AD_SPEND_SYNC_DAYS = 90

export type CampaignSpend = CampaignSpendRow

export type AdSpendSyncResult =
  | {
      ok: true
      since: string
      until: string
      /** Campañas distintas con gasto en el rango. */
      campaigns: number
      /** Renglones campaña-día guardados. */
      rows: number
      /** Renglones viejos que Meta ya no reporta y se borraron. */
      removed: number
      skipped: number
      truncated: boolean
      currencies: string[]
    }
  | { ok: false; reason: MetaInsightsFailureReason; detail?: string }

export interface AdSpendOverview {
  /** Hay cuenta publicitaria y token guardados. */
  configured: boolean
  lastSyncedAt: Date | null
  campaigns: CampaignSpend[]
}

function clampSyncDays(days: number): number {
  if (!Number.isFinite(days)) return DEFAULT_AD_SPEND_SYNC_DAYS
  return Math.min(MAX_AD_SPEND_SYNC_DAYS, Math.max(1, Math.floor(days)))
}

/**
 * Baja de Meta la inversión de los últimos `days` días (incluido hoy) y la
 * guarda. Es idempotente: correrlo dos veces deja exactamente lo mismo, y los
 * días que Meta reajustó quedan con la cifra nueva.
 */
export async function syncAdSpend(
  days: number = DEFAULT_AD_SPEND_SYNC_DAYS,
  now: Date = new Date(),
): Promise<AdSpendSyncResult> {
  const window = campaignWindow(clampSyncDays(days), now)
  const result = await fetchCampaignInsights({ since: window.since, until: window.until })
  if (!result.ok) return result

  const syncStartedAt = new Date()
  const saved = await upsertAdSpendDays(
    result.rows.map((row) => ({
      adAccountId: result.adAccountId,
      campaignId: row.campaignId,
      campaignName: row.campaignName,
      date: dateOnlyToUtc(row.date),
      spend: row.spend,
      impressions: row.impressions,
      clicks: row.clicks,
      currency: row.currency,
    })),
    syncStartedAt,
  )

  // Con una descarga parcial no se puede saber qué días dejaron de existir.
  const removed = result.truncated
    ? 0
    : await deleteStaleAdSpend({
        adAccountId: result.adAccountId,
        from: dateOnlyToUtc(window.since),
        to: dateOnlyToUtc(window.until),
        syncStartedAt,
      })

  return {
    ok: true,
    since: window.since,
    until: window.until,
    campaigns: new Set(result.rows.map((row) => row.campaignId)).size,
    rows: saved,
    removed,
    skipped: result.skipped,
    truncated: result.truncated,
    currencies: [...new Set(result.rows.map((row) => row.currency))].sort(),
  }
}

/** Inversión por campaña en los últimos `days` días de la cuenta configurada. */
export async function getCampaignSpend(
  days: number,
  now: Date = new Date(),
): Promise<CampaignSpend[]> {
  return (await getAdSpendOverview(days, now)).campaigns
}

/**
 * Lo que necesita el panel: si hay credenciales, cuándo se sincronizó y la
 * inversión por campaña. Solo mira la cuenta configurada hoy: si se cambia de
 * cuenta, el gasto de la anterior no se mezcla.
 */
export async function getAdSpendOverview(
  days: number,
  now: Date = new Date(),
): Promise<AdSpendOverview> {
  const credentials = await getMetaMarketingCredentials()
  if (!credentials) return { configured: false, lastSyncedAt: null, campaigns: [] }

  const window = campaignWindow(days, now)
  const [campaigns, lastSyncedAt] = await Promise.all([
    sumAdSpendByCampaign(credentials.adAccountId, dateOnlyToUtc(window.since)),
    findLatestAdSpendSync(credentials.adAccountId),
  ])
  return { configured: true, lastSyncedAt, campaigns }
}
