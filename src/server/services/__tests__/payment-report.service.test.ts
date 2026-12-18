import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const groupOrdersByPaymentOutcome = vi.fn()
const groupPaymentFailureReasons = vi.fn()
const findOrdersNeedingPaymentReview = vi.fn()

vi.mock("@/server/repositories/order.repository", () => ({
  groupOrdersByPaymentOutcome: (...args: unknown[]) => groupOrdersByPaymentOutcome(...args),
  groupPaymentFailureReasons: (...args: unknown[]) => groupPaymentFailureReasons(...args),
  findOrdersNeedingPaymentReview: (...args: unknown[]) => findOrdersNeedingPaymentReview(...args),
}))

const { buildPaymentGatewayRows, getPaymentOutcomeReport, PAYMENT_REPORT_LIMIT } = await import(
  "../payment-report.service"
)

const NOW = new Date("2026-12-18T12:00:00.000Z")
const DAY = 24 * 60 * 60 * 1000

beforeEach(() => {
  groupOrdersByPaymentOutcome.mockReset().mockResolvedValue([])
  groupPaymentFailureReasons.mockReset().mockResolvedValue([])
  findOrdersNeedingPaymentReview.mockReset().mockResolvedValue([])
  vi.spyOn(console, "error").mockImplementation(() => {})
})

describe("buildPaymentGatewayRows", () => {
  it("suma por pasarela y calcula la tasa de rechazo con rechazados y fallidos", () => {
    const { gateways, totals } = buildPaymentGatewayRows([
      { paymentMethod: "epayco", paymentStatus: "APPROVED", orders: 6 },
      { paymentMethod: "epayco", paymentStatus: "REJECTED", orders: 3 },
      { paymentMethod: "epayco", paymentStatus: "FAILED", orders: 1 },
      { paymentMethod: "addi", paymentStatus: "APPROVED", orders: 1 },
      { paymentMethod: "addi", paymentStatus: "EXPIRED", orders: 2 },
      { paymentMethod: null, paymentStatus: "PENDING", orders: 4 },
    ])

    expect(gateways).toEqual([
      { paymentMethod: "epayco", total: 10, approved: 6, rejected: 4, expired: 0, pending: 0, rejectionRate: 40 },
      { paymentMethod: null, total: 4, approved: 0, rejected: 0, expired: 0, pending: 4, rejectionRate: 0 },
      { paymentMethod: "addi", total: 3, approved: 1, rejected: 0, expired: 2, pending: 0, rejectionRate: 0 },
    ])
    expect(totals).toEqual({
      paymentMethod: null,
      total: 17,
      approved: 7,
      rejected: 4,
      expired: 2,
      pending: 4,
      rejectionRate: 23.5,
    })
  })

  it("sin pedidos la tasa queda vacía, no en cero", () => {
    const { gateways, totals } = buildPaymentGatewayRows([])
    expect(gateways).toEqual([])
    expect(totals.rejectionRate).toBeNull()
  })
})

describe("getPaymentOutcomeReport", () => {
  it("consulta desde el inicio de la ventana y arma motivos y pedidos para revisar", async () => {
    groupOrdersByPaymentOutcome.mockResolvedValue([
      { paymentMethod: "mercadopago", paymentStatus: "REJECTED", orders: 2 },
      { paymentMethod: "mercadopago", paymentStatus: "APPROVED", orders: 2 },
    ])
    groupPaymentFailureReasons.mockResolvedValue([
      { paymentMethod: "mercadopago", reason: "cc_rejected_other_reason", orders: 1 },
      { paymentMethod: "mercadopago", reason: "cc_rejected_insufficient_amount", orders: 3 },
    ])
    findOrdersNeedingPaymentReview.mockResolvedValue([
      {
        id: "ord_1",
        status: "CANCELLED",
        paymentMethod: "epayco",
        paymentReference: "123",
        paymentReviewReason: "late_approval",
        paymentReviewAt: new Date("2026-12-17T10:00:00.000Z"),
        paymentStatusReason: null,
        total: { toString: () => "150000" },
      },
    ])

    const report = await getPaymentOutcomeReport(7, NOW)

    const since = new Date(NOW.getTime() - 7 * DAY)
    expect(groupOrdersByPaymentOutcome).toHaveBeenCalledWith(since)
    expect(groupPaymentFailureReasons).toHaveBeenCalledWith(since)
    expect(findOrdersNeedingPaymentReview).toHaveBeenCalledWith(since, PAYMENT_REPORT_LIMIT)
    expect(report.failed).toBe(false)
    expect(report.gateways[0]).toMatchObject({ paymentMethod: "mercadopago", rejectionRate: 50 })
    expect(report.reasons.map((row) => row.reason)).toEqual([
      "cc_rejected_insufficient_amount",
      "cc_rejected_other_reason",
    ])
    expect(report.reviews).toEqual([
      {
        id: "ord_1",
        status: "CANCELLED",
        paymentMethod: "epayco",
        paymentReference: "123",
        reviewReason: "late_approval",
        reviewAt: new Date("2026-12-17T10:00:00.000Z"),
        total: 150000,
      },
    ])
  })

  it("si la base falla devuelve un reporte vacío marcado como fallido", async () => {
    groupOrdersByPaymentOutcome.mockRejectedValue(new Error("db caída"))

    const report = await getPaymentOutcomeReport(1, NOW)

    expect(report.failed).toBe(true)
    expect(report.gateways).toEqual([])
    expect(report.reasons).toEqual([])
    expect(report.reviews).toEqual([])
  })
})
