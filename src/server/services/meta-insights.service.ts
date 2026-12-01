import "server-only"

import { z } from "zod"
import { getMetaMarketingCredentials } from "@/server/services/store-settings.service"

/**
 * Cliente mínimo de Insights de la API de Marketing de Meta: inversión por
 * campaña y por día. Mismo estilo que `meta-conversions.service.ts` (`fetch` +
 * timeout), sin el SDK de Facebook.
 *
 * Nunca lanza: devuelve un resultado tipado para que quien sincroniza decida qué
 * mostrar. El token viaja en la cabecera `Authorization`, no en la URL, y no se
 * escribe en ningún log.
 */

const GRAPH_API_VERSION = "v21.0"
const GRAPH_API_HOST = "graph.facebook.com"
const REQUEST_TIMEOUT_MS = 8_000
/** Tope de páginas: con 500 filas por página cubre de sobra 90 días de cualquier cuenta. */
export const MAX_INSIGHTS_PAGES = 20
const PAGE_SIZE = 500
const INSIGHTS_FIELDS = [
  "campaign_id",
  "campaign_name",
  "spend",
  "impressions",
  "clicks",
  "date_start",
  "account_currency",
].join(",")
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
/** Máximo que cabe en `AdSpendDaily.spend` (DECIMAL(12,2)). */
const MAX_SPEND = 9_999_999_999.99
/** Máximo de un INTEGER de PostgreSQL. */
const MAX_COUNT = 2_147_483_647
const MAX_DETAIL_LENGTH = 300

export interface MetaInsightsDateRange {
  /** `YYYY-MM-DD`, incluido. */
  since: string
  /** `YYYY-MM-DD`, incluido. */
  until: string
}

export interface MetaCampaignDailyInsight {
  campaignId: string
  campaignName: string | null
  /** `YYYY-MM-DD` en la zona horaria de la cuenta publicitaria. */
  date: string
  spend: number
  impressions: number
  clicks: number
  /** Moneda de la cuenta (`account_currency`). No se asume COP. */
  currency: string
}

export type MetaInsightsFailureReason =
  | "not-configured"
  | "invalid-range"
  | "request-failed"
  | "http-error"
  | "invalid-response"

export type MetaInsightsResult =
  | {
      ok: true
      adAccountId: string
      rows: MetaCampaignDailyInsight[]
      pages: number
      /** Se alcanzó el tope de páginas y quedaron datos sin bajar. */
      truncated: boolean
      /** Filas que Meta devolvió incompletas o con cifras ilegibles. */
      skipped: number
    }
  | { ok: false; reason: MetaInsightsFailureReason; detail?: string }

const InsightsPageSchema = z.object({
  data: z.array(z.unknown()),
  paging: z.object({ next: z.string().optional() }).optional(),
})

const InsightRowSchema = z.object({
  campaign_id: z.string().regex(/^\d+$/),
  campaign_name: z.string().optional(),
  spend: z.union([z.string(), z.number()]),
  impressions: z.union([z.string(), z.number()]).optional(),
  clicks: z.union([z.string(), z.number()]).optional(),
  date_start: z.string().regex(DATE_PATTERN),
  account_currency: z.string().regex(/^[A-Za-z]{3}$/),
})

/**
 * Meta manda el gasto como texto ("12345.67") en la moneda de la cuenta.
 * Devuelve `null` si no es un número no negativo legible.
 */
export function parseMetaAmount(value: unknown): number | null {
  let parsed: number
  if (typeof value === "number") {
    parsed = value
  } else if (typeof value === "string" && /^\d+(\.\d+)?$/.test(value.trim())) {
    parsed = Number(value.trim())
  } else {
    return null
  }
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_SPEND) return null
  return Math.round(parsed * 100) / 100
}

/** Impresiones y clics: enteros no negativos; lo ilegible cuenta como 0. */
export function parseMetaCount(value: unknown): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d+$/.test(value.trim())
        ? Number(value.trim())
        : 0
  if (!Number.isFinite(parsed) || parsed < 0) return 0
  return Math.min(Math.floor(parsed), MAX_COUNT)
}

function parseRow(raw: unknown): MetaCampaignDailyInsight | null {
  const parsed = InsightRowSchema.safeParse(raw)
  if (!parsed.success) return null
  const spend = parseMetaAmount(parsed.data.spend)
  if (spend === null) return null
  const name = parsed.data.campaign_name?.trim()
  return {
    campaignId: parsed.data.campaign_id,
    campaignName: name && name.length > 0 ? name : null,
    date: parsed.data.date_start,
    spend,
    impressions: parseMetaCount(parsed.data.impressions),
    clicks: parseMetaCount(parsed.data.clicks),
    currency: parsed.data.account_currency.toUpperCase(),
  }
}

export function buildInsightsUrl(adAccountId: string, range: MetaInsightsDateRange): string {
  const url = new URL(
    `https://${GRAPH_API_HOST}/${GRAPH_API_VERSION}/act_${adAccountId}/insights`,
  )
  url.searchParams.set("level", "campaign")
  url.searchParams.set("time_increment", "1")
  url.searchParams.set("fields", INSIGHTS_FIELDS)
  url.searchParams.set("time_range", JSON.stringify({ since: range.since, until: range.until }))
  url.searchParams.set("limit", String(PAGE_SIZE))
  return url.toString()
}

/** Solo se sigue `paging.next` si apunta a la Graph API: ahí va el token. */
function isTrustedGraphUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === "https:" && url.hostname === GRAPH_API_HOST
  } catch {
    return false
  }
}

/** Quita el token de cualquier texto que vaya a un log o a la interfaz. */
function redact(text: string, token: string): string {
  const withoutToken = token.length > 0 ? text.split(token).join("[token]") : text
  return withoutToken
    .replace(/access_token=[^&\s"']+/gi, "access_token=[token]")
    .slice(0, MAX_DETAIL_LENGTH)
}

/** Extrae el mensaje del error de la Graph API (`{ error: { message, code } }`). */
function describeGraphError(status: number, body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown; code?: unknown } }
    const message = typeof parsed.error?.message === "string" ? parsed.error.message : null
    const code = typeof parsed.error?.code === "number" ? ` (código ${parsed.error.code})` : ""
    if (message) return `HTTP ${status}: ${message}${code}`
  } catch {
    // No era JSON: se usa el texto tal cual.
  }
  return `HTTP ${status}: ${body || "sin detalle"}`
}

function isValidRange(range: MetaInsightsDateRange): boolean {
  return DATE_PATTERN.test(range.since) && DATE_PATTERN.test(range.until) && range.since <= range.until
}

/**
 * Baja la inversión diaria por campaña del rango pedido, recorriendo todas las
 * páginas hasta {@link MAX_INSIGHTS_PAGES}.
 */
export async function fetchCampaignInsights(
  range: MetaInsightsDateRange,
): Promise<MetaInsightsResult> {
  if (!isValidRange(range)) {
    return { ok: false, reason: "invalid-range", detail: `${range.since} → ${range.until}` }
  }

  const credentials = await getMetaMarketingCredentials()
  if (!credentials) return { ok: false, reason: "not-configured" }
  const { adAccountId, accessToken } = credentials

  const rows: MetaCampaignDailyInsight[] = []
  let skipped = 0
  let pages = 0
  let nextUrl: string | null = buildInsightsUrl(adAccountId, range)

  while (nextUrl && pages < MAX_INSIGHTS_PAGES) {
    let response: Response
    try {
      response = await fetch(nextUrl, {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        cache: "no-store",
      })
    } catch (error: unknown) {
      const timedOut = error instanceof Error && error.name === "TimeoutError"
      const detail = timedOut
        ? `Meta no respondió en ${REQUEST_TIMEOUT_MS / 1000} s`
        : redact(error instanceof Error ? error.message : String(error), accessToken)
      console.error(`[meta-insights] No se pudo consultar la inversión de act_${adAccountId}: ${detail}`)
      return { ok: false, reason: "request-failed", detail }
    }

    if (!response.ok) {
      const body = await response.text().catch(() => "")
      const detail = redact(describeGraphError(response.status, body), accessToken)
      console.error(`[meta-insights] Meta rechazó la consulta de act_${adAccountId}: ${detail}`)
      return { ok: false, reason: "http-error", detail }
    }

    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      console.error(`[meta-insights] Respuesta de Meta que no es JSON (act_${adAccountId})`)
      return { ok: false, reason: "invalid-response", detail: "La respuesta de Meta no es JSON" }
    }

    const page = InsightsPageSchema.safeParse(payload)
    if (!page.success) {
      console.error(`[meta-insights] Respuesta de Meta sin la lista de datos (act_${adAccountId})`)
      return { ok: false, reason: "invalid-response", detail: "La respuesta de Meta no trae datos" }
    }

    pages += 1
    for (const raw of page.data.data) {
      const row = parseRow(raw)
      if (row) rows.push(row)
      else skipped += 1
    }

    const next = page.data.paging?.next ?? null
    if (next && !isTrustedGraphUrl(next)) {
      console.error(`[meta-insights] Paginación hacia un dominio que no es la Graph API; se detiene`)
      return {
        ok: false,
        reason: "invalid-response",
        detail: "Meta devolvió un enlace de paginación inesperado",
      }
    }
    nextUrl = next
  }

  const truncated = nextUrl !== null
  if (truncated) {
    console.warn(
      `[meta-insights] Se alcanzó el tope de ${MAX_INSIGHTS_PAGES} páginas para act_${adAccountId}; la inversión quedó incompleta`,
    )
  }
  if (skipped > 0) {
    console.warn(`[meta-insights] ${skipped} filas de Meta sin campaña, fecha, moneda o gasto legible`)
  }

  return { ok: true, adAccountId, rows, pages, truncated, skipped }
}
