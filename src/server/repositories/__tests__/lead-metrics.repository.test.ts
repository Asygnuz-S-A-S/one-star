import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const queryRawMock = vi.hoisted(() => vi.fn())

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    $queryRaw: queryRawMock,
  },
}))

import {
  findBotSummary,
  findCampaignPerformance,
  findHandoffReasons,
  findHandoffResolutionStats,
  findPendingHumanHandoffs,
  findStageCounts,
} from "../lead-metrics.repository"

function extractSqlFromCall(callIndex = 0): string {
  const [strings] = queryRawMock.mock.calls[callIndex] as [TemplateStringsArray, ...unknown[]]
  return strings.join("?")
}

describe("lead-metrics.repository", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-11-30T12:00:00.000Z"))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe("findBotSummary", () => {
    it("convierte bigints y decimales de PostgreSQL y aplica filtro de pedidos APPROVED no cancelados", async () => {
      queryRawMock.mockResolvedValueOnce([
        {
          new_conversations: BigInt(42),
          active_conversations: BigInt(85),
          from_ads: BigInt(29),
          requested_human: BigInt(14),
          pending_human_now: BigInt(3),
          bot_paused_count: BigInt(6),
          opted_out_count: BigInt(2),
          paid_orders_count: BigInt(11),
          paid_revenue: "3450000.00",
          converting_leads_count: BigInt(9),
        },
      ])

      const result = await findBotSummary(30)

      expect(result).toEqual({
        newConversations: 42,
        activeConversations: 85,
        fromAds: 29,
        requestedHuman: 14,
        pendingHumanNow: 3,
        botPausedCount: 6,
        optedOutCount: 2,
        paidOrdersCount: 11,
        paidRevenue: 3450000,
        convertingLeadsCount: 9,
      })

      const sql = extractSqlFromCall(0)
      expect(sql).toContain(`"paymentStatus" = 'APPROVED'`)
      expect(sql).toContain(`"status" <> 'CANCELLED'`)
      expect(sql).toContain(`"leadId" IS NOT NULL`)
      expect(sql).toContain(`'HANDOFF_RESOLVED'`)

      const [, firstParam] = queryRawMock.mock.calls[0]
      expect(firstParam).toEqual(new Date("2026-10-31T12:00:00.000Z"))
    })

    it("devuelve ceros cuando la consulta no retorna filas o trae nulos", async () => {
      queryRawMock.mockResolvedValueOnce([])

      const result = await findBotSummary(7)

      expect(result).toEqual({
        newConversations: 0,
        activeConversations: 0,
        fromAds: 0,
        requestedHuman: 0,
        pendingHumanNow: 0,
        botPausedCount: 0,
        optedOutCount: 0,
        paidOrdersCount: 0,
        paidRevenue: 0,
        convertingLeadsCount: 0,
      })
    })
  })

  describe("findStageCounts", () => {
    it("agrupa conversaciones activas por LeadStage en la ventana", async () => {
      queryRawMock.mockResolvedValueOnce([
        { stage: "NUEVO", total: BigInt(20) },
        { stage: "INTERESADO", total: BigInt(15) },
        { stage: "COMPRO", total: BigInt(4) },
      ])

      const rows = await findStageCounts(7)

      expect(rows).toEqual([
        { stage: "NUEVO", count: 20 },
        { stage: "INTERESADO", count: 15 },
        { stage: "COMPRO", count: 4 },
      ])
      expect(extractSqlFromCall(0)).toContain(`GROUP BY "stage"`)
    })
  })

  describe("findCampaignPerformance", () => {
    it("incluye conversaciones con y sin utmCampaign y convierte ingresos y conteos", async () => {
      queryRawMock.mockResolvedValueOnce([
        {
          campaign: "black_week_vans",
          conversations: BigInt(30),
          requested_human: BigInt(5),
          paid_orders: BigInt(4),
          converting_conversations: BigInt(3),
          revenue: "1200000.00",
        },
        {
          campaign: null,
          conversations: BigInt(12),
          requested_human: BigInt(2),
          paid_orders: BigInt(1),
          converting_conversations: BigInt(1),
          revenue: null,
        },
      ])

      const rows = await findCampaignPerformance(90, 20)

      expect(rows).toEqual([
        {
          campaign: "black_week_vans",
          conversations: 30,
          requestedHuman: 5,
          paidOrders: 4,
          convertingConversations: 3,
          revenue: 1200000,
        },
        {
          campaign: null,
          conversations: 12,
          requestedHuman: 2,
          paidOrders: 1,
          convertingConversations: 1,
          revenue: 0,
        },
      ])

      const sql = extractSqlFromCall(0)
      expect(sql).toContain(`"paymentStatus" = 'APPROVED'`)
      expect(sql).toContain(`GROUP BY campaign`)
      const params = queryRawMock.mock.calls[0].slice(1)
      expect(params[params.length - 1]).toBe(20)
    })

    it("usa el límite por defecto de 30 filas", async () => {
      queryRawMock.mockResolvedValueOnce([])

      await findCampaignPerformance(30)

      const params = queryRawMock.mock.calls[0].slice(1)
      expect(params[params.length - 1]).toBe(30)
    })
  })

  describe("findHandoffReasons", () => {
    it("agrupa motivos desde HANDOFF_REQUESTED y respaldo de Lead.handoffReason", async () => {
      queryRawMock.mockResolvedValueOnce([
        { reason: "Consulta de talla", total: BigInt(8) },
        { reason: null, total: BigInt(3) },
      ])

      const rows = await findHandoffReasons(30, 10)

      expect(rows).toEqual([
        { reason: "Consulta de talla", count: 8 },
        { reason: null, count: 3 },
      ])

      const sql = extractSqlFromCall(0)
      expect(sql).toContain(`'HANDOFF_REQUESTED'`)
      expect(sql).toContain(`handoffReason`)
      const params = queryRawMock.mock.calls[0].slice(1)
      expect(params[params.length - 1]).toBe(10)
    })

    it("usa el límite por defecto de 15 filas", async () => {
      queryRawMock.mockResolvedValueOnce([])

      await findHandoffReasons(7)

      const params = queryRawMock.mock.calls[0].slice(1)
      expect(params[params.length - 1]).toBe(15)
    })
  })

  describe("findPendingHumanHandoffs", () => {
    it("filtra needsHuman sin HANDOFF_RESOLVED posterior y ordena ASC por antigüedad", async () => {
      const oldest = new Date("2026-11-30T08:00:00.000Z")
      queryRawMock.mockResolvedValueOnce([
        {
          id: "lead_1",
          wa_phone: "573001112233",
          name: "Camila",
          stage: "CHECKOUT",
          handoff_reason: "Problema con pago PSE",
          handoff_at: oldest,
          waiting_since: oldest,
          bot_paused: true,
          utm_campaign: "ctwa_noviembre",
        },
      ])

      const rows = await findPendingHumanHandoffs(25)

      expect(rows).toEqual([
        {
          id: "lead_1",
          waPhone: "573001112233",
          name: "Camila",
          stage: "CHECKOUT",
          handoffReason: "Problema con pago PSE",
          handoffAt: oldest,
          waitingSince: oldest,
          botPaused: true,
          utmCampaign: "ctwa_noviembre",
        },
      ])

      const sql = extractSqlFromCall(0)
      expect(sql).toContain(`l."needsHuman" = true`)
      expect(sql).toContain(`NOT EXISTS`)
      expect(sql).toContain(`'HANDOFF_RESOLVED'`)
      expect(sql).toContain(`ASC`)
      expect(queryRawMock.mock.calls[0][1]).toBe(25)
    })

    it("usa el límite por defecto de 50 filas", async () => {
      queryRawMock.mockResolvedValueOnce([])

      await findPendingHumanHandoffs()

      expect(queryRawMock.mock.calls[0][1]).toBe(50)
    })
  })

  describe("findHandoffResolutionStats", () => {
    it("calcula el promedio redondeado en segundos cuando existen resoluciones emparejadas", async () => {
      queryRawMock.mockResolvedValueOnce([
        { avg_seconds: "842.7", resolved_count: BigInt(6) },
      ])

      const stats = await findHandoffResolutionStats(30)

      expect(stats).toEqual({
        avgResolutionSeconds: 843,
        resolvedCount: 6,
      })

      const sql = extractSqlFromCall(0)
      expect(sql).toContain(`'HANDOFF_RESOLVED'`)
      expect(sql).toContain(`'HANDOFF_REQUESTED'`)
      expect(sql).toContain(`l."handoffAt"`)
    })

    it("devuelve avgResolutionSeconds null cuando no hay escalamientos resueltos", async () => {
      queryRawMock.mockResolvedValueOnce([
        { avg_seconds: null, resolved_count: BigInt(0) },
      ])

      const stats = await findHandoffResolutionStats(7)

      expect(stats).toEqual({
        avgResolutionSeconds: null,
        resolvedCount: 0,
      })
    })

    it("maneja resultado vacío o promedio negativo con seguridad", async () => {
      queryRawMock.mockResolvedValueOnce([])
      await expect(findHandoffResolutionStats(7)).resolves.toEqual({
        avgResolutionSeconds: null,
        resolvedCount: 0,
      })

      queryRawMock.mockResolvedValueOnce([
        { avg_seconds: -10, resolved_count: BigInt(1) },
      ])
      await expect(findHandoffResolutionStats(7)).resolves.toEqual({
        avgResolutionSeconds: 0,
        resolvedCount: 1,
      })
    })
  })
})
