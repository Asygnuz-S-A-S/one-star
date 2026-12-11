import "server-only"
import { Prisma, type WebEventType } from "@prisma/client"
import { campaignWindow } from "@/lib/analytics/campaign-window"
import { normalizeUtmValue } from "@/lib/analytics/utm"
import { prisma } from "../db/prisma"

export interface UpsertWebVisitorInput {
  anonId: string
  landingPath: string | null
  referrer: string | null
  device: string | null
  utm: {
    source: string | null
    medium: string | null
    campaign: string | null
    content: string | null
    term: string | null
    /** `utm_id`: id de campaña de Meta, llave del cruce con la inversión. */
    id: string | null
  }
}

/**
 * Crea el visitante en su primera visita o solo refresca `lastSeenAt` en las
 * siguientes. Los datos de primer toque (landing, referrer, UTMs) NO se
 * sobrescriben si ya existen; si el visitante llegó antes sin UTMs y luego entra
 * desde una campaña con UTM, se completan una sola vez de forma atómica.
 */
export async function upsertWebVisitor(input: UpsertWebVisitorInput) {
  const visitor = await prisma.webVisitor.upsert({
    where: { anonId: input.anonId },
    create: {
      anonId: input.anonId,
      landingPath: input.landingPath,
      referrer: input.referrer,
      device: input.device,
      utmSource: input.utm.source,
      utmMedium: input.utm.medium,
      utmCampaign: input.utm.campaign,
      utmContent: input.utm.content,
      utmTerm: input.utm.term,
      utmId: input.utm.id,
    },
    update: { lastSeenAt: new Date() },
    select: { id: true, metaFbc: true },
  })

  if (input.utm.campaign || input.utm.source || input.utm.id) {
    await prisma.webVisitor.updateMany({
      where: { id: visitor.id, utmCampaign: null, utmSource: null, utmId: null },
      data: {
        utmSource: input.utm.source,
        utmMedium: input.utm.medium,
        utmCampaign: input.utm.campaign,
        utmContent: input.utm.content,
        utmTerm: input.utm.term,
        utmId: input.utm.id,
      },
    })
  }

  return visitor
}

/**
 * Cambia el `fbc` de respaldo del visitante solo si sigue valiendo `expected`
 * (escritura condicional: si otra pestaña ya lo cambió, no se pisa). `next`
 * en `null` lo borra, que es lo que pasa cuando la persona rechaza las cookies.
 */
export async function replaceVisitorMetaFbc(
  visitorId: string,
  expected: string | null,
  next: string | null,
): Promise<boolean> {
  const result = await prisma.webVisitor.updateMany({
    where: { id: visitorId, metaFbc: expected },
    data: { metaFbc: next },
  })
  return result.count > 0
}

export interface CreateWebEventInput {
  visitorId: string
  sessionId: string
  type: WebEventType
  path: string
  categorySlug: string | null
  productSlug: string | null
  brandSlug: string | null
  searchTerm: string | null
  filters: Prisma.InputJsonValue | undefined
  /** Detalle de un evento explícito del embudo (ver `funnel-events.ts`). */
  data?: Prisma.InputJsonValue
}

export async function createWebEvent(input: CreateWebEventInput) {
  return prisma.webEvent.create({
    data: {
      visitorId: input.visitorId,
      sessionId: input.sessionId,
      type: input.type,
      path: input.path,
      categorySlug: input.categorySlug,
      productSlug: input.productSlug,
      brandSlug: input.brandSlug,
      searchTerm: input.searchTerm,
      ...(input.filters === undefined ? {} : { filters: input.filters }),
      ...(input.data === undefined ? {} : { data: input.data }),
    },
    select: { id: true },
  })
}

/** Vincula el visitante anónimo con la persona real cuando se identifica. */
export async function linkWebVisitorIdentity(
  anonId: string,
  identity: { userId?: string; leadId?: string },
) {
  return prisma.webVisitor.updateMany({
    where: { anonId },
    data: identity,
  })
}

export interface TopSlugRow {
  slug: string
  visits: number
}

/** Categorías más vistas en una ventana de días. Alimenta el retargeting. */
export async function findTopCategories(days: number, limit: number): Promise<TopSlugRow[]> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
  const rows = await prisma.webEvent.groupBy({
    by: ["categorySlug"],
    where: {
      categorySlug: { not: null },
      occurredAt: { gte: since },
      type: { in: ["CATEGORY_VIEW", "FILTER_APPLY"] },
    },
    _count: { _all: true },
    orderBy: { _count: { categorySlug: "desc" } },
    take: limit,
  })

  return rows.map((row) => ({
    slug: row.categorySlug ?? "",
    visits: row._count._all,
  }))
}

/** Eventos de filtro de los últimos días, para contar qué se filtra más. */
export async function findRecentFilterEvents(days: number, limit: number) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
  return prisma.webEvent.findMany({
    where: { type: "FILTER_APPLY", occurredAt: { gte: since } },
    select: { filters: true },
    take: limit,
  })
}

/** Retención: borra lo más viejo que la ventana configurada. */
export async function deleteWebEventsOlderThan(cutoff: Date) {
  const result = await prisma.webEvent.deleteMany({ where: { occurredAt: { lt: cutoff } } })
  return result.count
}

// ---------------------------------------------------------------------------
// Consultas agregadas del panel de analítica (`/admin/analitica`).
// Son de solo lectura y se apoyan en los índices de `WebEvent`:
// (type, occurredAt), (productSlug, occurredAt) y (occurredAt).
// ---------------------------------------------------------------------------

function sinceDate(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000)
}

export interface AnalyticsSummaryRow {
  visitors: number
  sessions: number
  /** Páginas vistas: los eventos explícitos del embudo (bolsa, pago) no cuentan. */
  events: number
  productViews: number
}

/** Tipos que son una vista de página (clasificados por ruta). */
const PAGE_VIEW_TYPES = [
  "PAGE_VIEW",
  "CATEGORY_VIEW",
  "PRODUCT_VIEW",
  "SEARCH",
  "FILTER_APPLY",
  "CHECKOUT_START",
  "PURCHASE",
] as const
/** Lista fija de literales del enum (nunca viene del usuario). */
const PAGE_VIEW_TYPES_SQL = Prisma.raw(PAGE_VIEW_TYPES.map((type) => `'${type}'`).join(", "))

/** Totales de la ventana: personas, visitas y vistas. */
export async function findAnalyticsSummary(days: number): Promise<AnalyticsSummaryRow> {
  const since = sinceDate(days)
  const [row] = await prisma.$queryRaw<
    { visitors: bigint; sessions: bigint; events: bigint; product_views: bigint }[]
  >`
    SELECT
      count(DISTINCT "visitorId") AS visitors,
      count(DISTINCT "sessionId") AS sessions,
      count(*) FILTER (WHERE "type" IN (${PAGE_VIEW_TYPES_SQL})) AS events,
      count(*) FILTER (WHERE "type" = 'PRODUCT_VIEW') AS product_views
    FROM "WebEvent"
    WHERE "occurredAt" >= ${since}
  `

  return {
    visitors: Number(row?.visitors ?? 0),
    sessions: Number(row?.sessions ?? 0),
    events: Number(row?.events ?? 0),
    productViews: Number(row?.product_views ?? 0),
  }
}

export interface TopProductRow {
  slug: string
  views: number
  people: number
}

/** Productos más vistos, con cuántas personas distintas los vieron. */
export async function findTopProducts(days: number, limit: number): Promise<TopProductRow[]> {
  const since = sinceDate(days)
  const rows = await prisma.$queryRaw<{ slug: string; views: bigint; people: bigint }[]>`
    SELECT "productSlug" AS slug, count(*) AS views, count(DISTINCT "visitorId") AS people
    FROM "WebEvent"
    WHERE "type" = 'PRODUCT_VIEW' AND "productSlug" IS NOT NULL AND "occurredAt" >= ${since}
    GROUP BY "productSlug"
    ORDER BY views DESC
    LIMIT ${limit}
  `
  return rows.map((row) => ({ slug: row.slug, views: Number(row.views), people: Number(row.people) }))
}

/**
 * Personas que vieron un producto y no lo compraron (en la ventana).
 * Es la lista accionable para retargeting. «Comprar» es un pedido con pago
 * aprobado de ese visitante que incluye el producto: la vista de la página de
 * respuesta no sirve, porque también la ve quien tuvo el pago rechazado.
 */
export async function findProductsViewedNotPurchased(
  days: number,
  limit: number,
): Promise<TopSlugRow[]> {
  const since = sinceDate(days)
  const rows = await prisma.$queryRaw<{ slug: string; visits: bigint }[]>`
    SELECT v."productSlug" AS slug, count(DISTINCT v."visitorId") AS visits
    FROM "WebEvent" v
    WHERE v."type" = 'PRODUCT_VIEW'
      AND v."productSlug" IS NOT NULL
      AND v."occurredAt" >= ${since}
      AND NOT EXISTS (
        SELECT 1
        FROM "WebVisitor" wv
        INNER JOIN "Order" o ON o."webVisitorId" = wv."anonId"
        INNER JOIN "OrderItem" oi ON oi."orderId" = o."id"
        INNER JOIN "Product" p ON p."id" = oi."productId"
        WHERE wv."id" = v."visitorId"
          AND o."paymentStatus" = 'APPROVED'
          AND o."paidAt" >= ${since}
          AND p."slug" = v."productSlug"
      )
    GROUP BY v."productSlug"
    ORDER BY visits DESC
    LIMIT ${limit}
  `
  return rows.map((row) => ({ slug: row.slug, visits: Number(row.visits) }))
}

export interface SearchTermRow {
  term: string
  searches: number
}

/** Qué busca la gente en la tienda. */
export async function findTopSearches(days: number, limit: number): Promise<SearchTermRow[]> {
  const since = sinceDate(days)
  const rows = await prisma.webEvent.groupBy({
    by: ["searchTerm"],
    where: { searchTerm: { not: null }, occurredAt: { gte: since } },
    _count: { _all: true },
    orderBy: { _count: { searchTerm: "desc" } },
    take: limit,
  })
  return rows.map((row) => ({ term: row.searchTerm ?? "", searches: row._count._all }))
}

export interface TrafficSourceRow {
  source: string
  medium: string | null
  visitors: number
}

/** De dónde llegaron los visitantes nuevos: UTM de primer toque, o el referrer. */
export async function findTrafficSources(days: number, limit: number): Promise<TrafficSourceRow[]> {
  const since = sinceDate(days)
  const rows = await prisma.$queryRaw<
    { source: string; medium: string | null; visitors: bigint }[]
  >`
    SELECT
      COALESCE(NULLIF("utmSource", ''), NULLIF("referrer", ''), 'directo') AS source,
      NULLIF("utmMedium", '') AS medium,
      count(*) AS visitors
    FROM "WebVisitor"
    WHERE "firstSeenAt" >= ${since}
    GROUP BY 1, 2
    ORDER BY visitors DESC
    LIMIT ${limit}
  `
  return rows.map((row) => ({
    source: row.source,
    medium: row.medium,
    visitors: Number(row.visitors),
  }))
}

export interface CampaignRevenueRow {
  /** `utm_id` normalizado. `null` = el pedido no trae id de campaña. */
  utmId: string | null
  /**
   * `utm_campaign` más reciente, solo para mostrar. Con `utmId` null y nombre,
   * el enlace traía campaña pero no `utm_id`; con ambos null, la venta fue directa.
   */
  campaign: string | null
  orders: number
  revenue: number
}

/**
 * Ventas pagadas por campaña, según la atribución congelada en el pedido. No
 * cruza con `WebVisitor`: el pedido ya guarda de dónde venía la persona.
 *
 * Solo cuenta ventas reales (pago aprobado y no cancelado), cortadas por la
 * fecha de pago en el mismo borde de días que la inversión. Los pedidos sin
 * `utm_id` no se descartan: van agrupados por nombre o a «directo».
 */
export async function findCampaignRevenue(
  days: number,
  now: Date = new Date(),
): Promise<CampaignRevenueRow[]> {
  const { sinceInstant } = campaignWindow(days, now)
  const groups = await prisma.order.groupBy({
    by: ["attributionUtmId", "attributionUtmCampaign"],
    where: {
      paymentStatus: "APPROVED",
      status: { not: "CANCELLED" },
      paidAt: { gte: sinceInstant },
    },
    _count: { _all: true },
    _sum: { total: true },
    _max: { paidAt: true },
  })

  // Un mismo id puede llegar con varios nombres (la campaña se renombró): se
  // suman bajo el id y se muestra el nombre del pago más reciente.
  const merged = new Map<string, { row: CampaignRevenueRow; nameAt: number }>()
  for (const group of groups) {
    const utmId = normalizeUtmValue(group.attributionUtmId)
    const name = group.attributionUtmCampaign?.trim() || null
    const nameKey = normalizeUtmValue(name)
    const key = utmId ? `id:${utmId}` : nameKey ? `nombre:${nameKey}` : "directo"
    const paidAt = group._max.paidAt?.getTime() ?? 0

    const entry = merged.get(key) ?? {
      row: { utmId, campaign: null, orders: 0, revenue: 0 },
      nameAt: -1,
    }
    entry.row.orders += group._count._all
    entry.row.revenue += Number(group._sum.total ?? 0)
    if (name && paidAt > entry.nameAt) {
      entry.row.campaign = name
      entry.nameAt = paidAt
    }
    merged.set(key, entry)
  }

  return [...merged.values()]
    .map(({ row }) => ({ ...row, revenue: Math.round(row.revenue * 100) / 100 }))
    .sort((a, b) => b.revenue - a.revenue)
}
