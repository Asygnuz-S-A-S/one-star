import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const findBotSummary = vi.fn()
const findStageCounts = vi.fn()
const findCampaignPerformance = vi.fn()
const findHandoffReasons = vi.fn()
const findPendingHumanHandoffs = vi.fn()
const findHandoffResolutionStats = vi.fn()

vi.mock("@/server/repositories/lead-metrics.repository", () => ({
  findBotSummary: (...args: unknown[]) => findBotSummary(...args),
  findStageCounts: (...args: unknown[]) => findStageCounts(...args),
  findCampaignPerformance: (...args: unknown[]) => findCampaignPerformance(...args),
  findHandoffReasons: (...args: unknown[]) => findHandoffReasons(...args),
  findPendingHumanHandoffs: (...args: unknown[]) => findPendingHumanHandoffs(...args),
  findHandoffResolutionStats: (...args: unknown[]) => findHandoffResolutionStats(...args),
}))

const {
  DEFAULT_BOT_METRICS_WINDOW,
  LEAD_STAGE_ENUM_ORDER,
  SIN_CAMPANA_LABEL,
  SIN_MOTIVO_LABEL,
  formatDurationSpanish,
  getBotMetricsDashboard,
  parseBotMetricsWindow,
} = await import("../lead-metrics.service")

const BASE_SUMMARY = {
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
}

beforeEach(() => {
  findBotSummary.mockReset().mockResolvedValue({ ...BASE_SUMMARY })
  findStageCounts.mockReset().mockResolvedValue([])
  findCampaignPerformance.mockReset().mockResolvedValue([])
  findHandoffReasons.mockReset().mockResolvedValue([])
  findPendingHumanHandoffs.mockReset().mockResolvedValue([])
  findHandoffResolutionStats.mockReset().mockResolvedValue({
    avgResolutionSeconds: null,
    resolvedCount: 0,
  })
})

describe("parseBotMetricsWindow", () => {
  it("acepta únicamente 7, 30 y 90 días", () => {
    expect(parseBotMetricsWindow("7")).toBe(7)
    expect(parseBotMetricsWindow("30")).toBe(30)
    expect(parseBotMetricsWindow("90")).toBe(90)
    expect(parseBotMetricsWindow(" 7 ")).toBe(7)
  })

  it("cae al valor por defecto (30) con valores inválidos o fuera de lista", () => {
    for (const raw of [undefined, null, "", "1", "15", "365", "-7", "abc", "7; DROP TABLE"]) {
      expect(parseBotMetricsWindow(raw)).toBe(DEFAULT_BOT_METRICS_WINDOW)
    }
  })
})

describe("formatDurationSpanish", () => {
  it("formatea segundos, minutos, horas y días en español", () => {
    expect(formatDurationSpanish(null)).toBeNull()
    expect(formatDurationSpanish(-5)).toBeNull()
    expect(formatDurationSpanish(Number.NaN)).toBeNull()
    expect(formatDurationSpanish(0)).toBe("< 1 min")
    expect(formatDurationSpanish(45)).toBe("45 seg")
    expect(formatDurationSpanish(60)).toBe("1 min")
    expect(formatDurationSpanish(840)).toBe("14 min")
    expect(formatDurationSpanish(3600)).toBe("1 h")
    expect(formatDurationSpanish(8100)).toBe("2 h 15 min")
    expect(formatDurationSpanish(86400)).toBe("1 d")
    expect(formatDurationSpanish(100800)).toBe("1 d 4 h")
  })
})

describe("getBotMetricsDashboard", () => {
  it("invoca todas las consultas en paralelo con la misma ventana", async () => {
    const dashboard = await getBotMetricsDashboard(90)

    expect(dashboard.days).toBe(90)
    expect(findBotSummary).toHaveBeenCalledWith(90)
    expect(findStageCounts).toHaveBeenCalledWith(90)
    expect(findCampaignPerformance).toHaveBeenCalledWith(90, 30)
    expect(findHandoffReasons).toHaveBeenCalledWith(90, 15)
    expect(findPendingHumanHandoffs).toHaveBeenCalledWith(50)
    expect(findHandoffResolutionStats).toHaveBeenCalledWith(90)
  })

  it("usa la ventana por defecto (30) si no se especifica", async () => {
    const dashboard = await getBotMetricsDashboard()

    expect(dashboard.days).toBe(DEFAULT_BOT_METRICS_WINDOW)
    expect(findBotSummary).toHaveBeenCalledWith(DEFAULT_BOT_METRICS_WINDOW)
  })

  it("calcula tasas de conversión y proporción de pauta sin dividir por cero", async () => {
    findBotSummary.mockResolvedValue({
      ...BASE_SUMMARY,
      newConversations: 50,
      activeConversations: 80,
      fromAds: 20,
      paidOrdersCount: 12,
      paidRevenue: 4800000,
      convertingLeadsCount: 10,
    })

    const panel = await getBotMetricsDashboard(30)

    expect(panel.summary.adsShare).toBe(25)
    expect(panel.summary.conversionRate).toBe(12.5)
    expect(panel.summary.paidRevenue).toBe(4800000)

    // Escenario sin datos: nunca NaN ni Infinity
    findBotSummary.mockResolvedValue({ ...BASE_SUMMARY })
    const vacio = await getBotMetricsDashboard(7)
    expect(vacio.summary.adsShare).toBe(0)
    expect(vacio.summary.conversionRate).toBe(0)
  })

  it("arma el embudo en el orden exacto del enum LeadStage con porcentajes de caída", async () => {
    findStageCounts.mockResolvedValue([
      { stage: "COMPRO", count: 5 },
      { stage: "NUEVO", count: 40 },
      { stage: "INTERESADO", count: 20 },
      { stage: "CHECKOUT", count: 10 },
      { stage: "ABANDONO", count: 15 },
    ])

    const panel = await getBotMetricsDashboard(30)

    expect(panel.stageFunnel.map((step) => step.stage)).toEqual(LEAD_STAGE_ENUM_ORDER)
    expect(panel.stageFunnel).toEqual([
      { stage: "NUEVO", label: "Nuevo", count: 40, shareOfTotal: 44.4, dropOffFromPrevious: null },
      { stage: "INTERESADO", label: "Interesado", count: 20, shareOfTotal: 22.2, dropOffFromPrevious: 50 },
      { stage: "CARRITO", label: "Carrito", count: 0, shareOfTotal: 0, dropOffFromPrevious: 100 },
      // Etapa anterior (CARRITO) está en 0 -> no divide por cero
      { stage: "CHECKOUT", label: "Checkout", count: 10, shareOfTotal: 11.1, dropOffFromPrevious: null },
      { stage: "COMPRO", label: "Compró", count: 5, shareOfTotal: 5.6, dropOffFromPrevious: 50 },
      // Más leads en ABANDONO (15) que en COMPRO (5) -> caída negativa (-200%)
      { stage: "ABANDONO", label: "Abandono", count: 15, shareOfTotal: 16.7, dropOffFromPrevious: -200 },
    ])
  })

  it("conserva conversaciones sin campaña en la fila 'Sin campaña' y calcula tasas por campaña", async () => {
    findCampaignPerformance.mockResolvedValue([
      {
        campaign: "lanzamiento_vans",
        conversations: 40,
        requestedHuman: 10,
        paidOrders: 6,
        convertingConversations: 4,
        revenue: 2100000,
      },
      {
        campaign: null,
        conversations: 20,
        requestedHuman: 2,
        paidOrders: 1,
        convertingConversations: 1,
        revenue: 350000,
      },
    ])

    const panel = await getBotMetricsDashboard(30)

    expect(panel.campaigns).toEqual([
      {
        campaign: "lanzamiento_vans",
        hasCampaign: true,
        conversations: 40,
        requestedHuman: 10,
        humanRequestRate: 25,
        paidOrders: 6,
        convertingConversations: 4,
        revenue: 2100000,
        conversionRate: 10,
      },
      {
        campaign: SIN_CAMPANA_LABEL,
        hasCampaign: false,
        conversations: 20,
        requestedHuman: 2,
        humanRequestRate: 10,
        paidOrders: 1,
        convertingConversations: 1,
        revenue: 350000,
        conversionRate: 5,
      },
    ])
  })

  it("formatea motivos de escalamiento, cola esperando humano y tiempo promedio de resolución", async () => {
    const now = new Date("2026-11-30T15:30:00.000Z")
    const twoHoursAgo = new Date("2026-11-30T13:15:00.000Z")
    const fiveMinutesAgo = new Date("2026-11-30T15:25:00.000Z")

    findHandoffReasons.mockResolvedValue([
      { reason: "Cambio de talla", count: 3 },
      { reason: null, count: 1 },
    ])
    findPendingHumanHandoffs.mockResolvedValue([
      {
        id: "l1",
        waPhone: "573001234567",
        name: "Laura",
        stage: "CHECKOUT",
        handoffReason: "No le pasa PSE",
        handoffAt: twoHoursAgo,
        waitingSince: twoHoursAgo,
        botPaused: true,
        utmCampaign: "black_week",
      },
      {
        id: "l2",
        waPhone: "573009998877",
        name: null,
        stage: "NUEVO",
        handoffReason: null,
        handoffAt: null,
        waitingSince: fiveMinutesAgo,
        botPaused: false,
        utmCampaign: null,
      },
    ])
    findHandoffResolutionStats.mockResolvedValue({
      avgResolutionSeconds: 900,
      resolvedCount: 8,
    })

    const panel = await getBotMetricsDashboard(7, now)

    expect(panel.handoffReasons).toEqual([
      { reason: "Cambio de talla", hasReason: true, count: 3, share: 75 },
      { reason: SIN_MOTIVO_LABEL, hasReason: false, count: 1, share: 25 },
    ])

    expect(panel.pendingHandoffs).toEqual([
      {
        id: "l1",
        waPhone: "573001234567",
        name: "Laura",
        stage: "CHECKOUT",
        stageLabel: "Checkout",
        handoffReason: "No le pasa PSE",
        handoffAt: twoHoursAgo.toISOString(),
        waitingSince: twoHoursAgo.toISOString(),
        waitingSeconds: 8100,
        waitingLabel: "2 h 15 min",
        botPaused: true,
        utmCampaign: "black_week",
      },
      {
        id: "l2",
        waPhone: "573009998877",
        name: "Prospecto WhatsApp",
        stage: "NUEVO",
        stageLabel: "Nuevo",
        handoffReason: null,
        handoffAt: null,
        waitingSince: fiveMinutesAgo.toISOString(),
        waitingSeconds: 300,
        waitingLabel: "5 min",
        botPaused: false,
        utmCampaign: null,
      },
    ])

    expect(panel.resolution).toEqual({
      avgResolutionSeconds: 900,
      avgResolutionLabel: "15 min",
      resolvedCount: 8,
    })
  })
})
