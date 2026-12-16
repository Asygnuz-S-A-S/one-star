import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getOrderById: vi.fn(),
  verifyGuestOrderSuccessToken: vi.fn(),
  getMercadoPagoConfig: vi.fn(),
  isMercadoPagoAvailable: vi.fn(),
  buildMercadoPagoOrder: vi.fn(),
  createMercadoPagoOrder: vi.fn(),
  updateOrderPaymentMethod: vi.fn(),
  extendStockReservation: vi.fn(),
  isPaymentGatewayEnabled: vi.fn(),
}))

vi.mock("next/headers", () => ({ headers: vi.fn().mockResolvedValue(new Headers()) }))
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: mocks.getSession } } }))
vi.mock("@/lib/site-url", () => ({ getSiteUrl: () => "https://tiendaonestar.com" }))
vi.mock("@/server/services/order.service", () => ({ getOrderById: mocks.getOrderById }))
vi.mock("@/server/services/guest-order.service", () => ({
  verifyGuestOrderSuccessToken: mocks.verifyGuestOrderSuccessToken,
}))
vi.mock("@/server/services/mercadopago-payment.service", () => ({
  getMercadoPagoConfig: mocks.getMercadoPagoConfig,
  isMercadoPagoAvailable: mocks.isMercadoPagoAvailable,
  buildMercadoPagoOrder: mocks.buildMercadoPagoOrder,
  createMercadoPagoOrder: mocks.createMercadoPagoOrder,
}))
vi.mock("@/server/services/payment-gateways.service", () => ({
  isPaymentGatewayEnabled: mocks.isPaymentGatewayEnabled,
}))
vi.mock("@/server/repositories/order.repository", () => ({
  updateOrderPaymentMethod: mocks.updateOrderPaymentMethod,
  extendStockReservation: mocks.extendStockReservation,
}))

import { getMercadoPagoAvailabilityAction, startMercadoPagoPaymentAction } from "../mercadopago.actions"

const pendingOrder = {
  id: "order_1",
  status: "PENDING",
  paymentStatus: "PENDING",
  customerEmail: "cliente@example.com",
  userId: "user_1",
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.isPaymentGatewayEnabled.mockResolvedValue(true)
  mocks.getMercadoPagoConfig.mockReturnValue({ accessToken: "t", webhookSecret: "s", maxInstallments: 12 })
  mocks.getOrderById.mockResolvedValue(pendingOrder)
  mocks.getSession.mockResolvedValue({ user: { id: "user_1" } })
  mocks.verifyGuestOrderSuccessToken.mockReturnValue(null)
  mocks.buildMercadoPagoOrder.mockReturnValue({ external_reference: "order_1" })
  mocks.createMercadoPagoOrder.mockResolvedValue({
    ok: true,
    checkoutUrl: "https://www.mercadopago.com.co/checkout/v1/redirect?order_id=ORD1",
    mpOrderId: "ORD1",
  })
})

describe("getMercadoPagoAvailabilityAction", () => {
  it("refleja si el servidor tiene credenciales", async () => {
    mocks.isMercadoPagoAvailable.mockReturnValue(true)
    expect(await getMercadoPagoAvailabilityAction()).toBe(true)
    mocks.isMercadoPagoAvailable.mockReturnValue(false)
    expect(await getMercadoPagoAvailabilityAction()).toBe(false)
  })

  it("apagado en el admin no se ofrece aunque haya credenciales", async () => {
    mocks.isMercadoPagoAvailable.mockReturnValue(true)
    mocks.isPaymentGatewayEnabled.mockResolvedValue(false)
    expect(await getMercadoPagoAvailabilityAction()).toBe(false)
    expect(mocks.isPaymentGatewayEnabled).toHaveBeenCalledWith("mercadopago")
  })
})

describe("startMercadoPagoPaymentAction", () => {
  it("apagado en el admin no inicia pagos nuevos", async () => {
    mocks.isPaymentGatewayEnabled.mockResolvedValue(false)
    const result = await startMercadoPagoPaymentAction({ orderId: "order_1" })
    expect(result.success).toBe(false)
    expect(mocks.createMercadoPagoOrder).not.toHaveBeenCalled()
    expect(mocks.updateOrderPaymentMethod).not.toHaveBeenCalled()
  })

  it("la cuenta dueña recibe la URL de pago y el pedido queda con método mercadopago", async () => {
    expect(await startMercadoPagoPaymentAction({ orderId: "order_1" })).toEqual({
      success: true,
      redirectUrl: "https://www.mercadopago.com.co/checkout/v1/redirect?order_id=ORD1",
    })
    expect(mocks.buildMercadoPagoOrder).toHaveBeenCalledWith(pendingOrder, "https://tiendaonestar.com", undefined, 12)
    expect(mocks.updateOrderPaymentMethod).toHaveBeenCalledWith("order_1", "mercadopago")
    expect(mocks.extendStockReservation).toHaveBeenCalledWith("order_1")
  })

  it("el invitado con token válido de su pedido puede pagar y el token va en el regreso", async () => {
    mocks.getOrderById.mockResolvedValue({ ...pendingOrder, userId: null })
    mocks.verifyGuestOrderSuccessToken.mockReturnValue({ orderId: "order_1" })
    const result = await startMercadoPagoPaymentAction({ orderId: "order_1", guestToken: "tok" })
    expect(result.success).toBe(true)
    expect(mocks.buildMercadoPagoOrder).toHaveBeenCalledWith(expect.anything(), "https://tiendaonestar.com", "tok", 12)
    expect(mocks.getSession).not.toHaveBeenCalled()
  })

  it("otra cuenta no puede iniciar el pago", async () => {
    mocks.getSession.mockResolvedValue({ user: { id: "otro" } })
    expect((await startMercadoPagoPaymentAction({ orderId: "order_1" })).success).toBe(false)
    expect(mocks.createMercadoPagoOrder).not.toHaveBeenCalled()
  })

  it("un invitado sin token no puede pagar un pedido sin cuenta", async () => {
    mocks.getOrderById.mockResolvedValue({ ...pendingOrder, userId: null })
    expect((await startMercadoPagoPaymentAction({ orderId: "order_1" })).success).toBe(false)
  })

  it("rechaza entradas inválidas, sin configuración o pedido inexistente", async () => {
    expect((await startMercadoPagoPaymentAction({ orderId: "../x" })).success).toBe(false)
    mocks.getMercadoPagoConfig.mockReturnValueOnce(null)
    expect((await startMercadoPagoPaymentAction({ orderId: "order_1" })).success).toBe(false)
    mocks.getOrderById.mockResolvedValueOnce(null)
    expect((await startMercadoPagoPaymentAction({ orderId: "order_1" })).success).toBe(false)
    expect(mocks.createMercadoPagoOrder).not.toHaveBeenCalled()
  })

  it("un pedido ya pagado o sin correo no se cobra", async () => {
    mocks.getOrderById.mockResolvedValueOnce({ ...pendingOrder, status: "PAID", paymentStatus: "APPROVED" })
    expect(await startMercadoPagoPaymentAction({ orderId: "order_1" })).toEqual({
      success: false,
      error: "Este pedido ya no está pendiente de pago.",
    })
    mocks.getOrderById.mockResolvedValueOnce({ ...pendingOrder, customerEmail: null })
    expect((await startMercadoPagoPaymentAction({ orderId: "order_1" })).success).toBe(false)
    expect(mocks.createMercadoPagoOrder).not.toHaveBeenCalled()
  })

  it("si Mercado Pago no crea el cobro, el pedido no cambia de método", async () => {
    mocks.createMercadoPagoOrder.mockResolvedValue({ ok: false, reason: "unavailable" })
    expect((await startMercadoPagoPaymentAction({ orderId: "order_1" })).success).toBe(false)
    expect(mocks.updateOrderPaymentMethod).not.toHaveBeenCalled()
  })
})
