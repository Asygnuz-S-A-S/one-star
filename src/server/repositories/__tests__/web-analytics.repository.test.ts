import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const upsert = vi.fn()
const updateMany = vi.fn()
const queryRaw = vi.fn()
const orderGroupBy = vi.fn()
const webEventCreate = vi.fn()
const webEventGroupBy = vi.fn()
const webEventFindMany = vi.fn()
const webEventDeleteMany = vi.fn()

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    webVisitor: {
      upsert: (...args: unknown[]) => upsert(...args),
      updateMany: (...args: unknown[]) => updateMany(...args),
    },
    order: {
      groupBy: (...args: unknown[]) => orderGroupBy(...args),
    },
    webEvent: {
      create: (...args: unknown[]) => webEventCreate(...args),
      groupBy: (...args: unknown[]) => webEventGroupBy(...args),
      findMany: (...args: unknown[]) => webEventFindMany(...args),
      deleteMany: (...args: unknown[]) => webEventDeleteMany(...args),
    },
    $queryRaw: (...args: unknown[]) => queryRaw(...args),
  },
}))

const {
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
  linkWebVisitorIdentity,
  replaceVisitorMetaFbc,
  upsertWebVisitor,
} = await import("../web-analytics.repository")

const NO_UTM = { source: null, medium: null, campaign: null, content: null, term: null, id: null }

beforeEach(() => {
  upsert.mockReset().mockResolvedValue({ id: "vis_1", metaFbc: null })
  updateMany.mockReset().mockResolvedValue({ count: 0 })
  queryRaw.mockReset().mockResolvedValue([])
  orderGroupBy.mockReset().mockResolvedValue([])
  webEventCreate.mockReset().mockResolvedValue({ id: "evt_1" })
  webEventGroupBy.mockReset().mockResolvedValue([])
  webEventFindMany.mockReset().mockResolvedValue([])
  webEventDeleteMany.mockReset().mockResolvedValue({ count: 0 })
})

describe("upsertWebVisitor", () => {
  it("no intenta completar UTMs cuando la visita no trae utm_source ni utm_campaign", async () => {
    await upsertWebVisitor({
      anonId: "anon-1",
      landingPath: null,
      referrer: null,
      device: "mobile",
      utm: NO_UTM,
    })

    expect(upsert).toHaveBeenCalledTimes(1)
    expect(updateMany).not.toHaveBeenCalled()
  })

  it("completa UTMs de forma atómica solo si el visitante aún no tenía atribución", async () => {
    await upsertWebVisitor({
      anonId: "anon-1",
      landingPath: null,
      referrer: null,
      device: "mobile",
      utm: {
        source: "meta",
        medium: "cpc",
        campaign: "lanzamiento_hoka",
        content: "reel_1",
        term: null,
        id: "120200000000001",
      },
    })

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ utmId: "120200000000001" }),
        select: { id: true, metaFbc: true },
      }),
    )
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "vis_1", utmCampaign: null, utmSource: null, utmId: null },
      data: {
        utmSource: "meta",
        utmMedium: "cpc",
        utmCampaign: "lanzamiento_hoka",
        utmContent: "reel_1",
        utmTerm: null,
        utmId: "120200000000001",
      },
    })
  })

  it("un enlace que solo trae utm_id también completa la atribución", async () => {
    await upsertWebVisitor({
      anonId: "anon-1",
      landingPath: null,
      referrer: null,
      device: "desktop",
      utm: { ...NO_UTM, id: "120200000000001" },
    })

    expect(updateMany).toHaveBeenCalledTimes(1)
  })
})

describe("replaceVisitorMetaFbc", () => {
  it("escribe solo si el valor guardado sigue siendo el esperado", async () => {
    updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })

    await expect(replaceVisitorMetaFbc("vis_1", null, "fb.1.1.abc")).resolves.toBe(true)
    await expect(replaceVisitorMetaFbc("vis_1", "fb.1.1.abc", null)).resolves.toBe(false)

    expect(updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: "vis_1", metaFbc: null },
      data: { metaFbc: "fb.1.1.abc" },
    })
    expect(updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: "vis_1", metaFbc: "fb.1.1.abc" },
      data: { metaFbc: null },
    })
  })
})

describe("findCampaignRevenue", () => {
  // 30 de noviembre de 2026, 20:00 en Colombia.
  const NOW = new Date("2026-12-01T01:00:00.000Z")

  function group(
    utmId: string | null,
    campaign: string | null,
    orders: number,
    total: string | null,
    paidAt: string,
  ) {
    return {
      attributionUtmId: utmId,
      attributionUtmCampaign: campaign,
      _count: { _all: orders },
      _sum: { total },
      _max: { paidAt: new Date(paidAt) },
    }
  }

  it("cuenta solo ventas reales, cortadas en la medianoche de Colombia", async () => {
    await findCampaignRevenue(7, NOW)

    expect(orderGroupBy).toHaveBeenCalledWith({
      by: ["attributionUtmId", "attributionUtmCampaign"],
      where: {
        paymentStatus: "APPROVED",
        status: { not: "CANCELLED" },
        // 24 de noviembre 00:00 en Colombia = 05:00 UTC.
        paidAt: { gte: new Date("2026-11-24T05:00:00.000Z") },
      },
      _count: { _all: true },
      _sum: { total: true },
      _max: { paidAt: true },
    })
  })

  it("suma por utm_id aunque la campaña se haya renombrado y no descarta nada", async () => {
    orderGroupBy.mockResolvedValue([
      group("120200000000001", "black_week", 2, "300000.00", "2026-11-25T15:00:00Z"),
      group("120200000000001", "black_week_v2", 1, "120000.50", "2026-11-29T15:00:00Z"),
      group(" 120200000000001 ", null, 1, "80000", "2026-11-26T15:00:00Z"),
      group(null, "Newsletter_Dic", 1, "50000", "2026-11-27T15:00:00Z"),
      group(null, "newsletter_dic", 1, "25000", "2026-11-28T15:00:00Z"),
      group(null, null, 4, "400000", "2026-11-28T15:00:00Z"),
      group(null, "  ", 1, null, "2026-11-28T15:00:00Z"),
    ])

    const rows = await findCampaignRevenue(7, NOW)

    expect(rows).toEqual([
      { utmId: "120200000000001", campaign: "black_week_v2", orders: 4, revenue: 500000.5 },
      { utmId: null, campaign: null, orders: 5, revenue: 400000 },
      { utmId: null, campaign: "newsletter_dic", orders: 2, revenue: 75000 },
    ])
  })
})

/** Texto SQL de la consulta cruda que recibió Prisma (plantilla etiquetada). */
function sqlText(): string {
  const [first, ...values] = queryRaw.mock.calls[0] ?? []
  const render = (value: unknown) =>
    value && typeof value === "object" && "sql" in value ? String((value as { sql: string }).sql) : "?"
  if (Array.isArray(first)) {
    return (first as string[]).map((part, i) => part + (i < values.length ? render(values[i]) : "")).join("")
  }
  return render(first)
}

describe("createWebEvent", () => {
  it("guarda el detalle del evento explícito en `data`", async () => {
    await createWebEvent({
      visitorId: "vis_1",
      sessionId: "ses_1",
      type: "ADD_TO_CART",
      path: "/productos/x",
      categorySlug: null,
      productSlug: "x",
      brandSlug: null,
      searchTerm: null,
      filters: undefined,
      data: { size: "40", quantity: 1 },
    })

    expect(webEventCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: "ADD_TO_CART", data: { size: "40", quantity: 1 } }),
      select: { id: true },
    })
    const sent = webEventCreate.mock.calls[0][0] as { data: Record<string, unknown> }
    expect(sent.data).not.toHaveProperty("filters")
  })

  it("una vista no manda `data`", async () => {
    await createWebEvent({
      visitorId: "vis_1",
      sessionId: "ses_1",
      type: "PAGE_VIEW",
      path: "/",
      categorySlug: null,
      productSlug: null,
      brandSlug: null,
      searchTerm: null,
      filters: undefined,
    })

    const sent = webEventCreate.mock.calls[0][0] as { data: Record<string, unknown> }
    expect(sent.data).not.toHaveProperty("data")
  })
})

describe("findAnalyticsSummary", () => {
  it("las páginas vistas no cuentan los eventos explícitos del embudo", async () => {
    queryRaw.mockResolvedValue([
      { visitors: BigInt(10), sessions: BigInt(12), events: BigInt(40), product_views: BigInt(15) },
    ])

    const summary = await findAnalyticsSummary(7)

    expect(summary).toEqual({ visitors: 10, sessions: 12, events: 40, productViews: 15 })
    const sql = sqlText()
    expect(sql).toContain("'PAGE_VIEW'")
    expect(sql).toContain("'PURCHASE'")
    expect(sql).not.toContain("'ADD_TO_CART'")
    expect(sql).not.toContain("'PAYMENT_ERROR'")
  })
})

describe("findProductsViewedNotPurchased", () => {
  it("compra = pedido aprobado del visitante con ese producto, no la vista de la página de éxito", async () => {
    queryRaw.mockResolvedValue([{ slug: "vans-old-skool", visits: BigInt(7) }])

    const rows = await findProductsViewedNotPurchased(30, 10)

    expect(rows).toEqual([{ slug: "vans-old-skool", visits: 7 }])
    const sql = sqlText()
    expect(sql).toContain(`o."paymentStatus" = 'APPROVED'`)
    expect(sql).toContain(`p."slug" = v."productSlug"`)
    expect(sql).not.toContain(`p."type" = 'PURCHASE'`)
  })
})

describe("consultas del panel", () => {
  it("findTopCategories cuenta vistas y filtros por categoría", async () => {
    webEventGroupBy.mockResolvedValue([{ categorySlug: "tenis", _count: { _all: 12 } }])

    await expect(findTopCategories(7, 5)).resolves.toEqual([{ slug: "tenis", visits: 12 }])
    expect(webEventGroupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        by: ["categorySlug"],
        where: expect.objectContaining({ type: { in: ["CATEGORY_VIEW", "FILTER_APPLY"] } }),
        take: 5,
      }),
    )
  })

  it("findRecentFilterEvents solo trae los filtros", async () => {
    await findRecentFilterEvents(30, 100)

    expect(webEventFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ type: "FILTER_APPLY" }), select: { filters: true }, take: 100 }),
    )
  })

  it("deleteWebEventsOlderThan devuelve cuántos borró", async () => {
    const cutoff = new Date("2026-06-01T00:00:00.000Z")
    webEventDeleteMany.mockResolvedValue({ count: 42 })

    await expect(deleteWebEventsOlderThan(cutoff)).resolves.toBe(42)
    expect(webEventDeleteMany).toHaveBeenCalledWith({ where: { occurredAt: { lt: cutoff } } })
  })

  it("linkWebVisitorIdentity vincula por la cookie del visitante", async () => {
    await linkWebVisitorIdentity("anon-1", { userId: "user_1" })

    expect(updateMany).toHaveBeenCalledWith({ where: { anonId: "anon-1" }, data: { userId: "user_1" } })
  })

  it("findTopProducts convierte vistas y personas", async () => {
    queryRaw.mockResolvedValue([{ slug: "vans", views: BigInt(30), people: BigInt(12) }])

    await expect(findTopProducts(7, 10)).resolves.toEqual([{ slug: "vans", views: 30, people: 12 }])
  })

  it("findTopSearches agrupa por término", async () => {
    webEventGroupBy.mockResolvedValue([{ searchTerm: "jordan", _count: { _all: 8 } }])

    await expect(findTopSearches(7, 10)).resolves.toEqual([{ term: "jordan", searches: 8 }])
  })

  it("findTrafficSources convierte los visitantes por origen", async () => {
    queryRaw.mockResolvedValue([{ source: "meta", medium: "paid", visitors: BigInt(50) }])

    await expect(findTrafficSources(7, 10)).resolves.toEqual([{ source: "meta", medium: "paid", visitors: 50 }])
  })
})
