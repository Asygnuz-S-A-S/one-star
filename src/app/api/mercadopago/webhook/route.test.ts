import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const mocks = vi.hoisted(() => ({
  verifyMercadoPagoSignature: vi.fn(),
  fetchMercadoPagoOrder: vi.fn(),
  applyPaymentNotification: vi.fn(),
}))

vi.mock("@/server/services/mercadopago-payment.service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/services/mercadopago-payment.service")>()
  return {
    ...original,
    verifyMercadoPagoSignature: mocks.verifyMercadoPagoSignature,
    fetchMercadoPagoOrder: mocks.fetchMercadoPagoOrder,
  }
})
vi.mock("@/server/services/payment.service", () => ({
  applyPaymentNotification: mocks.applyPaymentNotification,
}))

import { POST } from "./route"

const mpOrder = {
  id: "ORD01ABC",
  status: "processed",
  statusDetail: "accredited",
  externalReference: "order_123456",
  totalAmount: "409000.00",
  totalPaidAmount: "409000.00",
}

function request(query = "?data.id=ORD01ABC&type=order", body: unknown = { type: "order", data: { id: "ORD01ABC" } }) {
  return new Request(`https://tienda.test/api/mercadopago/webhook${query}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-signature": "ts=1,v1=abc", "x-request-id": "req-1" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  mocks.verifyMercadoPagoSignature.mockReturnValue(true)
  mocks.fetchMercadoPagoOrder.mockResolvedValue(mpOrder)
  mocks.applyPaymentNotification.mockResolvedValue({ outcome: "paid", order: { id: "order_123456" } })
})

describe("POST /api/mercadopago/webhook", () => {
  it("valida la firma con el id del query y aplica la order consultada a Mercado Pago", async () => {
    const response = await POST(request())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: "ok", outcome: "paid" })
    expect(mocks.verifyMercadoPagoSignature).toHaveBeenCalledWith({
      xSignature: "ts=1,v1=abc",
      xRequestId: "req-1",
      dataId: "ORD01ABC",
    })
    expect(mocks.fetchMercadoPagoOrder).toHaveBeenCalledWith("ORD01ABC")
    expect(mocks.applyPaymentNotification).toHaveBeenCalledWith({
      orderId: "order_123456",
      refPayco: "ORD01ABC",
      amount: "409000.00",
      codResponse: "1",
      paymentMethod: "mercadopago",
    })
  })

  it("sin firma secreta configurada responde 503 y no consulta nada", async () => {
    mocks.verifyMercadoPagoSignature.mockReturnValue(null)
    expect((await POST(request())).status).toBe(503)
    expect(mocks.fetchMercadoPagoOrder).not.toHaveBeenCalled()
  })

  it("firma inválida responde 401", async () => {
    mocks.verifyMercadoPagoSignature.mockReturnValue(false)
    expect((await POST(request())).status).toBe(401)
    expect(mocks.applyPaymentNotification).not.toHaveBeenCalled()
  })

  it("otros eventos se ignoran con 200", async () => {
    const response = await POST(request("?data.id=123&type=payment", { type: "payment", data: { id: "123" } }))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: "ignored" })
    expect(mocks.fetchMercadoPagoOrder).not.toHaveBeenCalled()
  })

  it("sin id válido responde 400", async () => {
    expect((await POST(request("", {}))).status).toBe(400)
  })

  it("toma el id del cuerpo si no viene en el query", async () => {
    await POST(request("", { type: "order", data: { id: "ORD01ABC" } }))
    expect(mocks.fetchMercadoPagoOrder).toHaveBeenCalledWith("ORD01ABC")
  })

  it("si no puede consultar la order responde 502 para que Mercado Pago reintente", async () => {
    mocks.fetchMercadoPagoOrder.mockResolvedValue(null)
    expect((await POST(request())).status).toBe(502)
    expect(mocks.applyPaymentNotification).not.toHaveBeenCalled()
  })

  it("una order sin referencia de pedido se ignora", async () => {
    mocks.fetchMercadoPagoOrder.mockResolvedValue({ ...mpOrder, externalReference: "" })
    const response = await POST(request())
    expect(await response.json()).toEqual({ status: "ignored" })
    expect(mocks.applyPaymentNotification).not.toHaveBeenCalled()
  })

  it("un pedido inexistente responde 200 (no hay nada que reintentar)", async () => {
    mocks.applyPaymentNotification.mockResolvedValue({ outcome: "order_not_found", order: null })
    expect((await POST(request())).status).toBe(200)
  })

  it("un error interno responde 500", async () => {
    mocks.applyPaymentNotification.mockRejectedValue(new Error("db"))
    expect((await POST(request())).status).toBe(500)
  })

  it("acepta notificaciones sin cuerpo", async () => {
    const response = await POST(
      new Request("https://tienda.test/api/mercadopago/webhook?data.id=ORD01ABC&type=order", {
        method: "POST",
        headers: { "x-signature": "ts=1,v1=abc" },
      })
    )
    expect(response.status).toBe(200)
  })
})
