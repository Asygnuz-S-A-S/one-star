import { beforeEach, describe, expect, it, vi } from "vitest"
import { Prisma } from "@prisma/client"

vi.mock("server-only", () => ({}))

const upsert = vi.fn()
const deleteMany = vi.fn()
const groupBy = vi.fn()
const findMany = vi.fn()
const aggregate = vi.fn()
const transaction = vi.fn()

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    adSpendDaily: {
      upsert: (...args: unknown[]) => upsert(...args),
      deleteMany: (...args: unknown[]) => deleteMany(...args),
      groupBy: (...args: unknown[]) => groupBy(...args),
      findMany: (...args: unknown[]) => findMany(...args),
      aggregate: (...args: unknown[]) => aggregate(...args),
    },
    $transaction: (...args: unknown[]) => transaction(...args),
  },
}))

const {
  deleteStaleAdSpend,
  findLatestAdSpendSync,
  sumAdSpendByCampaign,
  upsertAdSpendDays,
} = await import("../ad-spend.repository")

const SYNCED_AT = new Date("2026-11-30T20:00:00.000Z")

function day(campaignId: string, date: string, spend: number) {
  return {
    adAccountId: "987654321",
    campaignId,
    campaignName: `Campaña ${campaignId}`,
    date: new Date(`${date}T00:00:00.000Z`),
    spend,
    impressions: 1000,
    clicks: 20,
    currency: "COP",
  }
}

beforeEach(() => {
  upsert.mockReset().mockImplementation((args: unknown) => args)
  deleteMany.mockReset().mockResolvedValue({ count: 0 })
  groupBy.mockReset().mockResolvedValue([])
  findMany.mockReset().mockResolvedValue([])
  aggregate.mockReset().mockResolvedValue({ _max: { syncedAt: null } })
  transaction.mockReset().mockImplementation(async (operations: unknown[]) => operations)
})

describe("upsertAdSpendDays", () => {
  it("hace upsert por la llave única y sobrescribe cifras en vez de sumarlas", async () => {
    const row = day("111", "2026-11-28", 50_000)

    await expect(upsertAdSpendDays([row], SYNCED_AT)).resolves.toBe(1)

    expect(upsert).toHaveBeenCalledWith({
      where: {
        adAccountId_campaignId_date: {
          adAccountId: "987654321",
          campaignId: "111",
          date: row.date,
        },
      },
      create: { ...row, syncedAt: SYNCED_AT },
      update: {
        campaignName: "Campaña 111",
        spend: 50_000,
        impressions: 1000,
        clicks: 20,
        currency: "COP",
        syncedAt: SYNCED_AT,
      },
    })
    // Nada de `increment`: re-sincronizar el mismo día deja la cifra de Meta tal cual.
    expect(JSON.stringify(upsert.mock.calls)).not.toContain("increment")
  })

  it("agrupa los upserts en transacciones de 100", async () => {
    const rows = Array.from({ length: 250 }, (_, index) => day(String(index), "2026-11-28", 1))

    await upsertAdSpendDays(rows, SYNCED_AT)

    expect(transaction).toHaveBeenCalledTimes(3)
    expect((transaction.mock.calls[0][0] as unknown[]).length).toBe(100)
    expect((transaction.mock.calls[2][0] as unknown[]).length).toBe(50)
  })

  it("no abre transacciones si no hay filas", async () => {
    await expect(upsertAdSpendDays([], SYNCED_AT)).resolves.toBe(0)
    expect(transaction).not.toHaveBeenCalled()
  })
})

describe("deleteStaleAdSpend", () => {
  it("borra solo los días del rango que no tocó esta sincronización", async () => {
    deleteMany.mockResolvedValue({ count: 2 })
    const from = new Date("2026-11-01T00:00:00.000Z")
    const to = new Date("2026-11-30T00:00:00.000Z")

    await expect(
      deleteStaleAdSpend({ adAccountId: "987654321", from, to, syncStartedAt: SYNCED_AT }),
    ).resolves.toBe(2)

    expect(deleteMany).toHaveBeenCalledWith({
      where: {
        adAccountId: "987654321",
        date: { gte: from, lte: to },
        syncedAt: { lt: SYNCED_AT },
      },
    })
  })
})

describe("sumAdSpendByCampaign", () => {
  it("suma por campaña, convierte el Decimal y usa el nombre más reciente", async () => {
    groupBy.mockResolvedValue([
      {
        campaignId: "111",
        currency: "COP",
        _sum: { spend: new Prisma.Decimal("150000.50"), impressions: 9000, clicks: 140 },
      },
      {
        campaignId: "222",
        currency: "COP",
        _sum: { spend: null, impressions: null, clicks: null },
      },
    ])
    findMany.mockResolvedValue([{ campaignId: "111", campaignName: "Black Week (renombrada)" }])
    const from = new Date("2026-11-24T00:00:00.000Z")

    const rows = await sumAdSpendByCampaign("987654321", from)

    expect(rows).toEqual([
      {
        campaignId: "111",
        campaignName: "Black Week (renombrada)",
        spend: 150000.5,
        impressions: 9000,
        clicks: 140,
        currency: "COP",
      },
      { campaignId: "222", campaignName: null, spend: 0, impressions: 0, clicks: 0, currency: "COP" },
    ])
    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        by: ["campaignId", "currency"],
        where: { adAccountId: "987654321", date: { gte: from } },
      }),
    )
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        distinct: ["campaignId"],
        orderBy: [{ campaignId: "asc" }, { date: "desc" }],
      }),
    )
  })
})

describe("findLatestAdSpendSync", () => {
  it("devuelve la última sincronización de la cuenta o null", async () => {
    aggregate.mockResolvedValueOnce({ _max: { syncedAt: SYNCED_AT } })
    await expect(findLatestAdSpendSync("987654321")).resolves.toBe(SYNCED_AT)
    expect(aggregate).toHaveBeenCalledWith({
      where: { adAccountId: "987654321" },
      _max: { syncedAt: true },
    })

    await expect(findLatestAdSpendSync("987654321")).resolves.toBeNull()
  })
})
