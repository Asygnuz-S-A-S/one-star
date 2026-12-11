import "server-only"
import { randomUUID } from "node:crypto"
import type { Prisma, WebEventType } from "@prisma/client"
import {
  classifyDevice,
  classifyWebEvent,
  normalizePath,
  type ClassifiedWebEvent,
} from "@/lib/analytics/web-events"
import { buildFbc, fbclidFromFbc, readFbclid, resolveClickTime } from "@/lib/analytics/fbc"
import { normalizeUtmValue } from "@/lib/analytics/utm"
import {
  getAdSpendOverview,
  type AdSpendOverview,
  type CampaignSpend,
} from "@/server/services/ad-spend.service"
import {
  createWebEvent,
  deleteWebEventsOlderThan,
  findAnalyticsSummary,
  findCampaignRevenue,
  findProductsViewedNotPurchased,
  findRecentFilterEvents,
  findTopCategories,
  findTopProducts,
  findTopSearches,
  findTrafficSources,
  replaceVisitorMetaFbc,
  upsertWebVisitor,
  type AnalyticsSummaryRow,
  type CampaignRevenueRow,
  type SearchTermRow,
  type TopProductRow,
  type TopSlugRow,
  type TrafficSourceRow,
} from "../repositories/web-analytics.repository"
import { getFunnelReport, type FunnelReport } from "./funnel-analytics.service"
import {
  FUNNEL_EVENT_TYPE,
  type FunnelEventName,
} from "@/lib/analytics/funnel-events"

/**
 * Analítica propia: recibe un hit del navegador, resuelve el visitante por su
 * cookie y guarda el evento ya clasificado.
 *
 * Nunca se guarda la IP ni el user-agent completo: solo una etiqueta gruesa de
 * dispositivo. Lo que se registra es navegación anónima; la identidad se
 * vincula aparte, cuando la persona se identifica.
 */

export const VISITOR_COOKIE = "os_vid"
export const SESSION_COOKIE = "os_sid"
/** Un año: mismo horizonte que una audiencia de retargeting. */
export const VISITOR_COOKIE_MAX_AGE = 60 * 60 * 24 * 365
/** Retención por defecto del histórico de eventos. */
export const DEFAULT_RETENTION_DAYS = 180

export function getWebAnalyticsRetentionDays(): number {
  const raw = process.env.WEB_ANALYTICS_RETENTION_DAYS?.trim()
  if (!raw) return DEFAULT_RETENTION_DAYS
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_RETENTION_DAYS
}

/** Elimina eventos web más antiguos que la ventana de retención configurada. */
export async function cleanupOldWebEvents(
  retentionDays = getWebAnalyticsRetentionDays(),
): Promise<number> {
  const days =
    Number.isFinite(retentionDays) && retentionDays > 0
      ? Math.floor(retentionDays)
      : DEFAULT_RETENTION_DAYS
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
  return deleteWebEventsOlderThan(cutoff)
}

export interface TrackHitInput {
  path: string
  query?: string
  referrer?: string | null
  userAgent?: string | null
  /** Cookies actuales; si faltan, el llamador debe sembrar las que se devuelven. */
  visitorCookie?: string | null
  sessionCookie?: string | null
  /** Cookie `onestar_cookie_consent`. Sin `accepted` no se guarda nada del clic del anuncio. */
  cookieConsent?: string | null
  /**
   * Reenvío que hace el navegador cuando la persona decide sobre las cookies.
   * No es una vista nueva: no crea `WebEvent`, solo recupera (o borra) el clic.
   */
  consentReplay?: boolean
  /** Cuándo llegó el `fbclid` según el navegador (ms). Solo cuenta en el reenvío. */
  clickedAt?: number | null
}

export interface TrackHitResult {
  /** `null` en el reenvío de consentimiento, que no registra una vista. */
  eventId: string | null
  classified: ClassifiedWebEvent
  /** Cookies a sembrar en la respuesta (vacío si ya venían). */
  cookiesToSet: Array<{ name: string; value: string; maxAge?: number }>
}

/** Un id de cookie válido: uuid v4 nuestro, nunca algo que mande el cliente. */
function isValidCookieId(value: string | null | undefined): value is string {
  if (!value) return false
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

/**
 * Lee las UTM del query. source, medium, campaign y utm_id son llaves de
 * agrupación: van en minúsculas y con espacios colapsados, así `Cyber_Monday` y
 * `cyber_monday` son la misma campaña. utm_content y utm_term quedan tal cual
 * porque pueden ser ids sensibles a mayúsculas.
 */
export function readUtm(query: string): TrackHitInputUtm {
  const params = new URLSearchParams(query.startsWith("?") ? query.slice(1) : query)
  const pick = (key: string) => {
    const value = params.get(key)?.trim()
    return value && value.length > 0 ? value.slice(0, 200) : null
  }
  const pickKey = (key: string) => normalizeUtmValue(pick(key))
  return {
    source: pickKey("utm_source"),
    medium: pickKey("utm_medium"),
    campaign: pickKey("utm_campaign"),
    content: pick("utm_content"),
    term: pick("utm_term"),
    id: pickKey("utm_id"),
  }
}

interface TrackHitInputUtm {
  source: string | null
  medium: string | null
  campaign: string | null
  content: string | null
  term: string | null
  id: string | null
}

const EMPTY_UTM: TrackHitInputUtm = {
  source: null,
  medium: null,
  campaign: null,
  content: null,
  term: null,
  id: null,
}

/**
 * Respaldo del `fbc` para cuando un bloqueador tumba el píxel (ver
 * `lib/analytics/fbc.ts`). La regla es distinta a la de los UTM, y es a propósito:
 * los UTM conservan el PRIMER toque, el `fbc` se REEMPLAZA con cada clic nuevo.
 * Meta solo empareja dentro de los 7 días siguientes al clic, así que un `fbc`
 * de primer toque quedaría vencido justo cuando la persona vuelve por otro
 * anuncio y compra.
 *
 * Consentimiento: sin `onestar_cookie_consent=accepted` no se guarda nada, y si
 * la persona rechaza se borra lo que hubiera. Es idempotente: aceptar, rechazar
 * y volver a aceptar con el mismo `fbclid` deja el mismo valor.
 */
async function syncVisitorFbc(
  visitor: { id: string; metaFbc: string | null },
  input: { query: string; consent: string | null; replay: boolean; clickedAt: number | null },
): Promise<void> {
  try {
    if (input.consent === "rejected") {
      if (visitor.metaFbc) await replaceVisitorMetaFbc(visitor.id, visitor.metaFbc, null)
      return
    }
    if (input.consent !== "accepted") return

    const fbclid = readFbclid(input.query)
    if (!fbclid || fbclidFromFbc(visitor.metaFbc) === fbclid) return

    const now = Date.now()
    // En una vista normal el clic es ahora; en el reenvío, cuando aterrizó.
    const clickedAt = input.replay ? resolveClickTime(input.clickedAt, now) : now
    await replaceVisitorMetaFbc(visitor.id, visitor.metaFbc, buildFbc(fbclid, clickedAt))
  } catch (error: unknown) {
    // Medir no puede romper la navegación.
    console.error("[analitica] No se pudo actualizar el fbc del visitante:", error)
  }
}

type CookieToSet = { name: string; value: string; maxAge?: number }

/** Resuelve visitante y sesión desde las cookies; las que falten o vengan manipuladas se crean. */
function resolveTrackingIds(
  visitorCookie: string | null | undefined,
  sessionCookie: string | null | undefined,
): { anonId: string; sessionId: string; isFirstHit: boolean; cookiesToSet: CookieToSet[] } {
  const cookiesToSet: CookieToSet[] = []

  let anonId = visitorCookie ?? null
  if (!isValidCookieId(anonId)) {
    anonId = randomUUID()
    cookiesToSet.push({ name: VISITOR_COOKIE, value: anonId, maxAge: VISITOR_COOKIE_MAX_AGE })
  }

  let sessionId = sessionCookie ?? null
  if (!isValidCookieId(sessionId)) {
    sessionId = randomUUID()
    // Sin maxAge: dura lo que dure la ventana del navegador.
    cookiesToSet.push({ name: SESSION_COOKIE, value: sessionId })
  }

  const isFirstHit = cookiesToSet.some((cookie) => cookie.name === VISITOR_COOKIE)
  return { anonId, sessionId, isFirstHit, cookiesToSet }
}

export async function trackWebHit(input: TrackHitInput): Promise<TrackHitResult> {
  const { anonId, sessionId, isFirstHit, cookiesToSet } = resolveTrackingIds(
    input.visitorCookie,
    input.sessionCookie,
  )

  const query = input.query ?? ""
  const path = normalizePath(input.path)
  const classified = classifyWebEvent(path, query)

  const replay = input.consentReplay === true
  const visitor = await upsertWebVisitor({
    anonId,
    landingPath: isFirstHit && !replay ? path : null,
    referrer: isFirstHit && !replay ? (input.referrer?.slice(0, 500) ?? null) : null,
    device: classifyDevice(input.userAgent),
    // El reenvío repite la URL de aterrizaje: sus UTM ya se registraron en la vista original.
    utm: replay ? EMPTY_UTM : readUtm(query),
  })

  await syncVisitorFbc(
    { id: visitor.id, metaFbc: visitor.metaFbc ?? null },
    { query, consent: input.cookieConsent ?? null, replay, clickedAt: input.clickedAt ?? null },
  )

  // El aterrizaje ya contó como vista: el reenvío no puede duplicarla.
  if (replay) return { eventId: null, classified, cookiesToSet }

  const event = await createWebEvent({
    visitorId: visitor.id,
    sessionId,
    type: classified.type as WebEventType,
    path,
    categorySlug: classified.categorySlug,
    productSlug: classified.productSlug,
    brandSlug: classified.brandSlug,
    searchTerm: classified.searchTerm,
    filters: classified.filters ?? undefined,
  })

  return { eventId: event.id, classified, cookiesToSet }
}

export interface TrackFunnelEventInput {
  event: FunnelEventName
  path: string
  /** Detalle ya validado por `trackEventSchema` (sin datos personales). */
  data: Record<string, unknown>
  userAgent?: string | null
  visitorCookie?: string | null
  sessionCookie?: string | null
}

export interface TrackFunnelEventResult {
  eventId: string
  cookiesToSet: CookieToSet[]
}

/**
 * Guarda un evento explícito del embudo (agregar a la bolsa, abrir la pasarela,
 * un error de pago…). Sigue las mismas reglas que una vista: nada de IP ni
 * user-agent completo, y no toca UTM ni el clic del anuncio (eso es de la vista
 * de aterrizaje, con su propio consentimiento).
 */
export async function trackFunnelEvent(input: TrackFunnelEventInput): Promise<TrackFunnelEventResult> {
  const { anonId, sessionId, isFirstHit, cookiesToSet } = resolveTrackingIds(
    input.visitorCookie,
    input.sessionCookie,
  )
  const path = normalizePath(input.path)

  const visitor = await upsertWebVisitor({
    anonId,
    landingPath: isFirstHit ? path : null,
    referrer: null,
    device: classifyDevice(input.userAgent),
    utm: EMPTY_UTM,
  })

  const productSlug =
    typeof input.data.productSlug === "string" ? input.data.productSlug.slice(0, 200) : null

  const event = await createWebEvent({
    visitorId: visitor.id,
    sessionId,
    type: FUNNEL_EVENT_TYPE[input.event] as WebEventType,
    path,
    categorySlug: null,
    productSlug,
    brandSlug: null,
    searchTerm: null,
    filters: undefined,
    data: stripUndefined(input.data),
  })

  return { eventId: event.id, cookiesToSet }
}

/** JSON sin claves `undefined` (Prisma no las acepta dentro de un Json). */
function stripUndefined(data: Record<string, unknown>): Prisma.InputJsonObject {
  const clean: Record<string, Prisma.InputJsonValue> = {}
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined && value !== null) clean[key] = value as Prisma.InputJsonValue
  }
  return clean
}

export interface FilterUsageRow {
  key: string
  value: string
  uses: number
}

/** Qué filtros usa más la gente, desarmando el JSON de cada evento. */
export async function getTopFilters(days = 30, limit = 20): Promise<FilterUsageRow[]> {
  const events = await findRecentFilterEvents(days, 5000)
  const counter = new Map<string, FilterUsageRow>()

  for (const event of events) {
    const filters = event.filters
    if (!filters || typeof filters !== "object" || Array.isArray(filters)) continue
    for (const [key, rawValue] of Object.entries(filters as Record<string, unknown>)) {
      if (typeof rawValue !== "string") continue
      // Un filtro puede traer varios valores: "negro,blanco"
      for (const value of rawValue.split(",")) {
        const clean = value.trim()
        if (clean.length === 0) continue
        const mapKey = `${key}:${clean}`
        const current = counter.get(mapKey)
        if (current) current.uses += 1
        else counter.set(mapKey, { key, value: clean, uses: 1 })
      }
    }
  }

  return [...counter.values()].sort((a, b) => b.uses - a.uses).slice(0, limit)
}

export async function getTopCategories(days = 30, limit = 20): Promise<TopSlugRow[]> {
  return findTopCategories(days, limit)
}

// ---------------------------------------------------------------------------
// Panel de analítica (`/admin/analitica`)
// ---------------------------------------------------------------------------

/** Ventanas que ofrece el panel. Cerrado a propósito: evita consultas enormes. */
export const ANALYTICS_WINDOWS = [1, 7, 30] as const
export type AnalyticsWindow = (typeof ANALYTICS_WINDOWS)[number]
export const DEFAULT_ANALYTICS_WINDOW: AnalyticsWindow = 7

/** Normaliza el parámetro de la URL: cualquier cosa rara cae en la ventana por defecto. */
export function parseAnalyticsWindow(raw: string | undefined | null): AnalyticsWindow {
  const parsed = Number(raw)
  return (ANALYTICS_WINDOWS as readonly number[]).includes(parsed)
    ? (parsed as AnalyticsWindow)
    : DEFAULT_ANALYTICS_WINDOW
}

// ---------------------------------------------------------------------------
// ROAS por campaña: ventas atribuidas (pedido) contra inversión (Meta).
// El cruce es SIEMPRE por id de campaña (`utm_id` = `campaign.id`), nunca por
// nombre: los nombres se reescriben en el administrador de anuncios.
// ---------------------------------------------------------------------------

/** Moneda en que cobra la tienda. La inversión en otra moneda no se divide contra ella. */
export const STORE_CURRENCY = "COP"

export type CampaignRoasStatus =
  /** Tiene inversión y ventas. */
  | "cruzada"
  /** Tiene inversión y ninguna venta: ROAS 0. Es información, no un error. */
  | "sin-ventas"
  /** Ventas con un `utm_id` que no aparece en la inversión (otra cuenta, orgánico o enlace copiado). */
  | "sin-inversion"
  /** Ventas con `utm_campaign` pero sin `utm_id`: el enlace está mal etiquetado. */
  | "sin-utm-id"
  /** Ventas que no traen ninguna campaña. */
  | "directo"

export interface CampaignRoasRow {
  key: string
  /** Id de campaña de Meta; `null` en las filas sin `utm_id`. */
  campaignId: string | null
  campaign: string
  /** `null` = no hay inversión registrada para esta fila. */
  spend: number | null
  currency: string | null
  revenue: number
  orders: number
  /** ingresos / inversión. `null` si no hay inversión o está en otra moneda. */
  roas: number | null
  status: CampaignRoasStatus
  /** La inversión está en otra moneda que las ventas: no se calcula ROAS. */
  currencyMismatch: boolean
}

export interface CampaignRoasTotals {
  /** Inversión en la moneda de la tienda. */
  spend: number
  /** Ventas de campañas que sí tienen inversión cruzada. */
  attributedRevenue: number
  attributedOrders: number
  roas: number | null
  /** Hay inversión en otra moneda que quedó fuera de los totales. */
  currencyMismatch: boolean
}

export interface CampaignRoasReport {
  /** Hay cuenta publicitaria y token de Meta guardados. */
  configured: boolean
  lastSyncedAt: Date | null
  /** No se pudo armar el reporte; el resto del panel sigue funcionando. */
  failed: boolean
  rows: CampaignRoasRow[]
  totals: CampaignRoasTotals
}

const EMPTY_ROAS_TOTALS: CampaignRoasTotals = {
  spend: 0,
  attributedRevenue: 0,
  attributedOrders: 0,
  roas: null,
  currencyMismatch: false,
}

const DIRECT_LABEL = "Directo / sin campaña"

const STATUS_ORDER: Record<CampaignRoasStatus, number> = {
  cruzada: 0,
  "sin-ventas": 0,
  "sin-inversion": 1,
  "sin-utm-id": 2,
  directo: 3,
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100
}

/** ingresos / inversión, sin dividir nunca por cero. */
function computeRoas(revenue: number, spend: number | null, currencyMismatch: boolean): number | null {
  if (currencyMismatch || spend === null || spend <= 0) return null
  return roundMoney(revenue / spend)
}

/**
 * Cruza ventas e inversión por id de campaña. Ninguna fila se pierde: lo que
 * tiene inversión aparece aunque no haya vendido, y lo que vendió aparece
 * aunque no tenga inversión, marcado con el motivo.
 */
export function buildCampaignRoas(
  revenueRows: CampaignRevenueRow[],
  spendRows: CampaignSpend[],
): Pick<CampaignRoasReport, "rows" | "totals"> {
  const revenueById = new Map<string, CampaignRevenueRow>()
  const withoutId: CampaignRevenueRow[] = []
  for (const row of revenueRows) {
    if (row.utmId) revenueById.set(row.utmId, row)
    else withoutId.push(row)
  }

  // Una cuenta tiene una sola moneda; si una campaña llegara en dos, se suma y se marca.
  const spendById = new Map<string, CampaignSpend & { mixedCurrency: boolean }>()
  for (const row of spendRows) {
    const id = normalizeUtmValue(row.campaignId) ?? row.campaignId
    const existing = spendById.get(id)
    if (existing) {
      existing.spend += row.spend
      existing.mixedCurrency ||= existing.currency !== row.currency
      existing.campaignName ??= row.campaignName
    } else {
      spendById.set(id, { ...row, mixedCurrency: false })
    }
  }

  const rows: CampaignRoasRow[] = []
  for (const [id, spend] of spendById) {
    const revenue = revenueById.get(id)
    revenueById.delete(id)
    const currencyMismatch = spend.mixedCurrency || spend.currency !== STORE_CURRENCY
    const revenueAmount = revenue?.revenue ?? 0
    const spendAmount = roundMoney(spend.spend)
    rows.push({
      key: `id:${id}`,
      campaignId: id,
      campaign: spend.campaignName ?? revenue?.campaign ?? `Campaña ${id}`,
      spend: spendAmount,
      currency: spend.currency,
      revenue: revenueAmount,
      orders: revenue?.orders ?? 0,
      roas: computeRoas(revenueAmount, spendAmount, currencyMismatch),
      status: revenueAmount > 0 || (revenue?.orders ?? 0) > 0 ? "cruzada" : "sin-ventas",
      currencyMismatch,
    })
  }

  for (const [id, revenue] of revenueById) {
    rows.push({
      key: `id:${id}`,
      campaignId: id,
      campaign: revenue.campaign ?? `utm_id ${id}`,
      spend: null,
      currency: null,
      revenue: revenue.revenue,
      orders: revenue.orders,
      roas: null,
      status: "sin-inversion",
      currencyMismatch: false,
    })
  }

  for (const revenue of withoutId) {
    rows.push({
      key: revenue.campaign ? `nombre:${revenue.campaign}` : "directo",
      campaignId: null,
      campaign: revenue.campaign ?? DIRECT_LABEL,
      spend: null,
      currency: null,
      revenue: revenue.revenue,
      orders: revenue.orders,
      roas: null,
      status: revenue.campaign ? "sin-utm-id" : "directo",
      currencyMismatch: false,
    })
  }

  rows.sort(
    (a, b) =>
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      (b.spend ?? 0) - (a.spend ?? 0) ||
      b.revenue - a.revenue,
  )

  const comparable = rows.filter((row) => row.spend !== null && !row.currencyMismatch)
  const spend = roundMoney(comparable.reduce((sum, row) => sum + (row.spend ?? 0), 0))
  const attributedRevenue = roundMoney(comparable.reduce((sum, row) => sum + row.revenue, 0))
  return {
    rows,
    totals: {
      spend,
      attributedRevenue,
      attributedOrders: comparable.reduce((sum, row) => sum + row.orders, 0),
      roas: computeRoas(attributedRevenue, spend, false),
      currencyMismatch: rows.some((row) => row.currencyMismatch),
    },
  }
}

/** ROAS por campaña para el panel. Si algo falla, se informa sin tumbar el resto. */
export async function getCampaignRoasReport(
  days: number,
  now: Date = new Date(),
): Promise<CampaignRoasReport> {
  let data: [CampaignRevenueRow[], AdSpendOverview]
  try {
    data = await Promise.all([findCampaignRevenue(days, now), getAdSpendOverview(days, now)])
  } catch (error: unknown) {
    console.error("[analitica] No se pudo armar el ROAS por campaña:", error)
    return { configured: false, lastSyncedAt: null, failed: true, rows: [], totals: EMPTY_ROAS_TOTALS }
  }

  const [revenue, overview] = data
  return {
    configured: overview.configured,
    lastSyncedAt: overview.lastSyncedAt,
    failed: false,
    ...buildCampaignRoas(revenue, overview.campaigns),
  }
}

export interface AnalyticsDashboard {
  days: AnalyticsWindow
  summary: AnalyticsSummaryRow
  /** Embudo completo, por campaña, conjunto y anuncio, más bolsa y errores de pago. */
  funnel: FunnelReport
  campaignRoas: CampaignRoasReport
  topProducts: TopProductRow[]
  viewedNotPurchased: TopSlugRow[]
  topCategories: TopSlugRow[]
  topFilters: FilterUsageRow[]
  topSearches: SearchTermRow[]
  trafficSources: TrafficSourceRow[]
}

/**
 * Arma el panel completo. Todas las consultas van en paralelo porque son
 * independientes entre sí y de solo lectura.
 */
export async function getAnalyticsDashboard(
  days: AnalyticsWindow = DEFAULT_ANALYTICS_WINDOW,
): Promise<AnalyticsDashboard> {
  const [
    summary,
    funnel,
    topProducts,
    viewedNotPurchased,
    topCategories,
    topFilters,
    topSearches,
    trafficSources,
    campaignRoas,
  ] = await Promise.all([
    findAnalyticsSummary(days),
    getFunnelReport(days),
    findTopProducts(days, 10),
    findProductsViewedNotPurchased(days, 10),
    findTopCategories(days, 10),
    getTopFilters(days, 10),
    findTopSearches(days, 10),
    findTrafficSources(days, 10),
    getCampaignRoasReport(days),
  ])

  return {
    days,
    summary,
    funnel,
    campaignRoas,
    topProducts,
    viewedNotPurchased,
    topCategories,
    topFilters,
    topSearches,
    trafficSources,
  }
}
