import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const fetchCampaignInsights = vi.fn()
const getMetaMarketingCredentials = vi.fn()
const upsertAdSpendDays = vi.fn()
const deleteStaleAdSpend = vi.fn()
const sumAdSpendByCampaign = vi.fn()
const findLatestAdSpendSync = vi.fn()

vi.mock("@/server/services/meta-insights.service", () => ({
  fetchCampaignInsights: (...args: unknown[]) => fetchCampaignInsights(...args),
}))
vi.mock("@/server/services/store-settings.service", () => ({
  getMetaMarketingCredentials: (...args: unknown[]) => getMetaMarketingCredentials(...args),
}))
vi.mock("@/server/repositories/ad-spend.repository", () => ({
  upsertAdSpendDays: (...args: unknown[]) => upsertAdSpendDays(...args),
  deleteStaleAdSpend: (...args: unknown[]) => deleteStaleAdSpend(...args),
  sumAdSpendByCampaign: (...args: unknown[]) => sumAdSpendByCampaign(...args),
  findLatestAdSpendSync: (...args: unknown[]) => findLatestAdSpendSync(...args),
}))

const {
  DEFAULT_AD_SPEND_SYNC_DAYS,
  getAdSpendOverview,
  getCampaignSpend,
  syncAdSpend,
} = await import("../ad-spend.service")

// 30 de noviembre de 2026, 20:00 en Colombia.
const NOW = new Date("2026-12-01T01:00:00.000Z")

function insight(campaignId: string, date: string, spend: number, currency = "COP") {
  return {
    campaignId,
    campaignName: `Campaña ${campaignId}`,
    date,
    spend,
    impressions: 100,
    clicks: 5,
    currency,
  }
}

beforeEach(() => {
  fetchCampaignInsights.mockReset()
  getMetaMarketingCredentials
    .mockReset()
    .mockResolvedValue({ adAccountId: "987654321", accessToken: "secreto" })
  upsertAdSpendDays.mockReset().mockImplementation(async (rows: unknown[]) => rows.length)
  deleteStaleAdSpend.mockReset().mockResolvedValue(0)
  sumAdSpendByCampaign.mockReset().mockResolvedValue([])
  findLatestAdSpendSync.mockReset().mockResolvedValue(null)
})

describe("syncAdSpend", () => {
  it("baja por defecto los últimos 30 días calendario de Colombia, hoy incluido", async () => {
    fetchCampaignInsights.mockResolvedValue({
      ok: true,
      adAccountId: "987654321",
      rows: [],
      pages: 1,
      truncated: false,
      skipped: 0,
    })

    await syncAdSpend(undefined, NOW)

    expect(DEFAULT_AD_SPEND_SYNC_DAYS).toBe(30)
    expect(fetchCampaignInsights).toHaveBeenCalledWith({ since: "2026-11-01", until: "2026-11-30" })
  })

  it("acota los días pedidos a 1..90", async () => {
    fetchCampaignInsights.mockResolvedValue({ ok: false, reason: "not-configured" })

    await syncAdSpend(500, NOW)
    await syncAdSpend(0, NOW)
    await syncAdSpend(Number.NaN, NOW)

    expect(fetchCampaignInsights.mock.calls.map(([range]) => range.since)).toEqual([
      "2026-09-02",
      "2026-11-30",
      "2026-11-01",
    ])
  })

  it("guarda cada día por la llave de la cuenta y borra lo que Meta ya no reporta", async () => {
    fetchCampaignInsights.mockResolvedValue({
      ok: true,
      adAccountId: "987654321",
      rows: [
        insight("111", "2026-11-28", 50_000),
        insight("111", "2026-11-29", 60_000),
        insight("222", "2026-11-29", 10_000),
      ],
      pages: 1,
      truncated: false,
      skipped: 1,
    })
    deleteStaleAdSpend.mockResolvedValue(2)

    const result = await syncAdSpend(30, NOW)

    expect(result).toEqual({
      ok: true,
      since: "2026-11-01",
      until: "2026-11-30",
      campaigns: 2,
      rows: 3,
      removed: 2,
      skipped: 1,
      truncated: false,
      currencies: ["COP"],
    })
    const [rows, syncStartedAt] = upsertAdSpendDays.mock.calls[0]
    expect(rows[0]).toEqual({
      adAccountId: "987654321",
      campaignId: "111",
      campaignName: "Campaña 111",
      date: new Date("2026-11-28T00:00:00.000Z"),
      spend: 50_000,
      impressions: 100,
      clicks: 5,
      currency: "COP",
    })
    expect(deleteStaleAdSpend).toHaveBeenCalledWith({
      adAccountId: "987654321",
      from: new Date("2026-11-01T00:00:00.000Z"),
      to: new Date("2026-11-30T00:00:00.000Z"),
      syncStartedAt,
    })
  })

  it("con una descarga incompleta guarda lo que llegó pero no borra nada", async () => {
    fetchCampaignInsights.mockResolvedValue({
      ok: true,
      adAccountId: "987654321",
      rows: [insight("111", "2026-11-28", 50_000, "USD")],
      pages: 20,
      truncated: true,
      skipped: 0,
    })

    const result = await syncAdSpend(30, NOW)

    expect(result).toMatchObject({ ok: true, truncated: true, removed: 0, currencies: ["USD"] })
    expect(upsertAdSpendDays).toHaveBeenCalled()
    expect(deleteStaleAdSpend).not.toHaveBeenCalled()
  })

  it("devuelve el error de Meta tal cual y no escribe nada", async () => {
    fetchCampaignInsights.mockResolvedValue({
      ok: false,
      reason: "http-error",
      detail: "HTTP 400: token vencido",
    })

    await expect(syncAdSpend(30, NOW)).resolves.toEqual({
      ok: false,
      reason: "http-error",
      detail: "HTTP 400: token vencido",
    })
    expect(upsertAdSpendDays).not.toHaveBeenCalled()
    expect(deleteStaleAdSpend).not.toHaveBeenCalled()
  })
})

describe("getAdSpendOverview / getCampaignSpend", () => {
  it("sin credenciales no consulta la base y lo dice", async () => {
    getMetaMarketingCredentials.mockResolvedValue(null)

    await expect(getAdSpendOverview(7, NOW)).resolves.toEqual({
      configured: false,
      lastSyncedAt: null,
      campaigns: [],
    })
    await expect(getCampaignSpend(7, NOW)).resolves.toEqual([])
    expect(sumAdSpendByCampaign).not.toHaveBeenCalled()
  })

  it("suma la cuenta configurada desde el primer día de la ventana", async () => {
    const campaigns = [
      {
        campaignId: "111",
        campaignName: "Black Week",
        spend: 110_000,
        impressions: 200,
        clicks: 10,
        currency: "COP",
      },
    ]
    const lastSyncedAt = new Date("2026-11-30T18:00:00.000Z")
    sumAdSpendByCampaign.mockResolvedValue(campaigns)
    findLatestAdSpendSync.mockResolvedValue(lastSyncedAt)

    await expect(getAdSpendOverview(7, NOW)).resolves.toEqual({
      configured: true,
      lastSyncedAt,
      campaigns,
    })
    expect(sumAdSpendByCampaign).toHaveBeenCalledWith(
      "987654321",
      new Date("2026-11-24T00:00:00.000Z"),
    )
    await expect(getCampaignSpend(7, NOW)).resolves.toEqual(campaigns)
  })
})
