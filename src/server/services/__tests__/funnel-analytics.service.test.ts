import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const findFirstFunnelEventAt = vi.fn()
const findFunnelSteps = vi.fn()
const findFunnelBreakdown = vi.fn()
const findAddedToCartNotPurchased = vi.fn()
const findPaymentErrors = vi.fn()
const findPaymentReturns = vi.fn()

vi.mock("@/server/repositories/funnel-analytics.repository", () => ({
  findFirstFunnelEventAt: (...args: unknown[]) => findFirstFunnelEventAt(...args),
  findFunnelSteps: (...args: unknown[]) => findFunnelSteps(...args),
  findFunnelBreakdown: (...args: unknown[]) => findFunnelBreakdown(...args),
  findAddedToCartNotPurchased: (...args: unknown[]) => findAddedToCartNotPurchased(...args),
  findPaymentErrors: (...args: unknown[]) => findPaymentErrors(...args),
  findPaymentReturns: (...args: unknown[]) => findPaymentReturns(...args),
}))

const { FUNNEL_STEPS, PAYMENT_ERRORS_DAYS, buildFunnelSteps, getFunnelReport, resolveFunnelSince } =
  await import("../funnel-analytics.service")

const NOW = new Date("2026-12-10T12:00:00.000Z")
const DAY = 24 * 60 * 60 * 1000

beforeEach(() => {
  findFirstFunnelEventAt.mockReset().mockResolvedValue(new Date("2026-11-01T00:00:00.000Z"))
  findFunnelSteps.mockReset().mockResolvedValue({ visitors: 0, steps: [0, 0, 0, 0, 0, 0] })
  findFunnelBreakdown.mockReset().mockResolvedValue([])
  findAddedToCartNotPurchased.mockReset().mockResolvedValue([])
  findPaymentErrors.mockReset().mockResolvedValue([])
  findPaymentReturns.mockReset().mockResolvedValue([])
})

describe("buildFunnelSteps", () => {
  it("arma los seis pasos con su conversión y su caída", () => {
    const steps = buildFunnelSteps({ steps: [200, 50, 40, 20, 16, 8] })

    expect(steps.map((step) => step.label)).toEqual([
      "Vieron producto",
      "Agregaron al carrito",
      "Fueron a pagar",
      "Crearon pedido",
      "Abrieron el pago",
      "Compraron",
    ])
    expect(steps[0]).toMatchObject({ people: 200, fromPrevious: null, drop: null, fromFirst: 100 })
    expect(steps[1]).toMatchObject({ people: 50, fromPrevious: 25, drop: 75, fromFirst: 25 })
    expect(steps[3]).toMatchObject({ people: 20, fromPrevious: 50, drop: 50, fromFirst: 10 })
    expect(steps[5]).toMatchObject({ people: 8, fromPrevious: 50, drop: 50, fromFirst: 4 })
  })

  it("redondea a un decimal", () => {
    const steps = buildFunnelSteps({ steps: [3, 1, 1, 1, 1, 1] })

    expect(steps[1].fromPrevious).toBe(33.3)
    expect(steps[1].drop).toBe(66.7)
  })

  it("no divide por cero cuando no hay datos", () => {
    const steps = buildFunnelSteps({ steps: [0, 0, 0, 0, 0, 0] })

    expect(steps).toHaveLength(FUNNEL_STEPS.length)
    for (const step of steps) {
      expect(step.people).toBe(0)
      expect(step.fromFirst).toBe(0)
      if (step.fromPrevious !== null) {
        expect(step.fromPrevious).toBe(0)
        expect(step.drop).toBe(0)
      }
    }
  })
})

describe("resolveFunnelSince", () => {
  const windowSince = new Date(NOW.getTime() - 7 * DAY)

  it("si la medición empezó dentro de la ventana, el embudo arranca ahí", () => {
    const measured = new Date(NOW.getTime() - 2 * DAY)
    expect(resolveFunnelSince(windowSince, measured)).toEqual({ since: measured, clamped: true })
  })

  it("si la medición es más vieja que la ventana, se usa la ventana", () => {
    const measured = new Date(NOW.getTime() - 40 * DAY)
    expect(resolveFunnelSince(windowSince, measured)).toEqual({ since: windowSince, clamped: false })
  })

  it("sin eventos todavía, se usa la ventana", () => {
    expect(resolveFunnelSince(windowSince, null)).toEqual({ since: windowSince, clamped: false })
  })
})

describe("getFunnelReport", () => {
  it("pide todas las consultas con el mismo inicio y los errores de la última semana", async () => {
    findFunnelSteps.mockResolvedValue({ visitors: 900, steps: [400, 100, 60, 30, 25, 10] })

    const report = await getFunnelReport(30, NOW)

    const since = new Date(NOW.getTime() - 30 * DAY)
    expect(findFunnelSteps).toHaveBeenCalledWith(since)
    expect(findFunnelBreakdown).toHaveBeenCalledWith(since, "campaign", 25)
    expect(findFunnelBreakdown).toHaveBeenCalledWith(since, "term", 25)
    expect(findFunnelBreakdown).toHaveBeenCalledWith(since, "content", 25)
    expect(findAddedToCartNotPurchased).toHaveBeenCalledWith(since, 10)
    expect(findPaymentReturns).toHaveBeenCalledWith(since)
    expect(findPaymentErrors).toHaveBeenCalledWith(new Date(NOW.getTime() - PAYMENT_ERRORS_DAYS * DAY), 20)
    expect(report.failed).toBe(false)
    expect(report.clamped).toBe(false)
    expect(report.visitors).toBe(900)
    expect(report.steps.map((step) => step.people)).toEqual([400, 100, 60, 30, 25, 10])
  })

  it("recorta la ventana a cuando empezó la medición", async () => {
    const measured = new Date(NOW.getTime() - 3 * DAY)
    findFirstFunnelEventAt.mockResolvedValue(measured)

    const report = await getFunnelReport(30, NOW)

    expect(report.clamped).toBe(true)
    expect(report.since).toEqual(measured)
    expect(findFunnelSteps).toHaveBeenCalledWith(measured)
  })

  it("arma las filas por campaña, conjunto y anuncio con su embudo", async () => {
    findFunnelBreakdown.mockImplementation(async (_since: Date, dimension: string) =>
      dimension === "term"
        ? [
            {
              campaign: "black_week",
              source: null,
              medium: null,
              term: "120200000000002",
              content: null,
              visitors: 50,
              steps: [40, 10, 8, 4, 4, 2],
            },
          ]
        : [],
    )

    const report = await getFunnelReport(7, NOW)

    expect(report.byTerm).toHaveLength(1)
    expect(report.byTerm[0]).toMatchObject({ key: "black_week|||120200000000002|", term: "120200000000002", visitors: 50 })
    expect(report.byTerm[0].steps[5]).toMatchObject({ key: "purchased", people: 2, fromPrevious: 50 })
  })

  it("pone etiqueta en español a los motivos de error y a los estados del pago", async () => {
    findPaymentErrors.mockResolvedValue([
      { reason: "script_load_failed", provider: "epayco", events: 3, people: 2, lastAt: null, lastDetail: null },
      { reason: "motivo_nuevo", provider: "epayco", events: 1, people: 1, lastAt: null, lastDetail: null },
    ])
    findPaymentReturns.mockResolvedValue([
      { status: "rejected", events: 4, people: 3 },
      { status: "raro", events: 1, people: 1 },
    ])

    const report = await getFunnelReport(7, NOW)

    expect(report.paymentErrors.map((row) => row.label)).toEqual(["No cargó el script de ePayco", "motivo_nuevo"])
    expect(report.paymentReturns.map((row) => row.label)).toEqual(["Rechazado", "raro"])
  })

  it("si la base falla, informa el error sin tumbar el panel", async () => {
    findFunnelSteps.mockRejectedValue(new Error("db caída"))
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    const report = await getFunnelReport(7, NOW)

    expect(report.failed).toBe(true)
    expect(report.steps).toHaveLength(6)
    expect(report.byCampaign).toEqual([])
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })
})
