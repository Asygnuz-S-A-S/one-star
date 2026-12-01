import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const upsert = vi.fn()
const updateMany = vi.fn()
const queryRaw = vi.fn()
const orderGroupBy = vi.fn()

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    webVisitor: {
      upsert: (...args: unknown[]) => upsert(...args),
      updateMany: (...args: unknown[]) => updateMany(...args),
    },
    order: {
      groupBy: (...args: unknown[]) => orderGroupBy(...args),
    },
    $queryRaw: (...args: unknown[]) => queryRaw(...args),
  },
}))

const {
  findCampaignRevenue,
  findUtmCampaignPerformance,
  replaceVisitorMetaFbc,
  upsertWebVisitor,
} = await import("../web-analytics.repository")

const NO_UTM = { source: null, medium: null, campaign: null, content: null, term: null, id: null }

beforeEach(() => {
  upsert.mockReset().mockResolvedValue({ id: "vis_1", metaFbc: null })
  updateMany.mockReset().mockResolvedValue({ count: 0 })
  queryRaw.mockReset().mockResolvedValue([])
  orderGroupBy.mockReset().mockResolvedValue([])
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

describe("findUtmCampaignPerformance", () => {
  it("convierte los conteos bigint de PostgreSQL a números", async () => {
    queryRaw.mockResolvedValue([
      {
        campaign: "black_week",
        source: "meta",
        medium: "paid_social",
        visitors: BigInt(120),
        product_viewers: BigInt(85),
        checkout_starters: BigInt(18),
        buyers: BigInt(6),
      },
    ])

    const rows = await findUtmCampaignPerformance(30, 25)

    expect(rows).toEqual([
      {
        campaign: "black_week",
        source: "meta",
        medium: "paid_social",
        visitors: 120,
        productViewers: 85,
        checkoutStarters: 18,
        buyers: 6,
      },
    ])
  })
})
