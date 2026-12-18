import { createHmac } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import {
  buildMercadoPagoOrder,
  createMercadoPagoOrder,
  fetchMercadoPagoOrder,
  getMercadoPagoConfig,
  isMercadoPagoAvailable,
  isMercadoPagoCheckoutUrl,
  mercadoPagoOrderToNotification,
  mercadoPagoStatusToPaymentCode,
  verifyMercadoPagoSignature,
} from "../mercadopago-payment.service"
import type { OrderDTO } from "../order.service"

const fetchMock = vi.fn()

function order(overrides: Partial<OrderDTO> = {}): OrderDTO {
  return {
    id: "cmxjot06q1llbnm0119xz2ze7",
    total: 409000,
    customerEmail: "cliente@example.com",
    customerName: "Juan Pablo Vargas Toro",
    items: [
      {
        id: "item_1",
        productId: "prod_1",
        productName: "TENIS CONVERSE CHUCK TAYLOR 70S NEGRA",
        productImage: null,
        quantity: 1,
        unitPrice: 399000,
        sku: "162058C_8",
        size: "8",
        color: "NEGRO",
        erpId: null,
      },
    ],
    ...overrides,
  } as OrderDTO
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock)
  fetchMock.mockReset()
  process.env.MERCADOPAGO_ACCESS_TOKEN = "APP_USR-test-token"
  process.env.MERCADOPAGO_WEBHOOK_SECRET = "firma-secreta"
  delete process.env.MERCADOPAGO_MAX_INSTALLMENTS
  vi.spyOn(console, "error").mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("getMercadoPagoConfig", () => {
  it("sin Access Token no hay configuración (falla cerrado)", () => {
    delete process.env.MERCADOPAGO_ACCESS_TOKEN
    expect(getMercadoPagoConfig()).toBeNull()
    expect(isMercadoPagoAvailable()).toBe(false)
  })

  it("lee token, firma y cuotas válidas", () => {
    process.env.MERCADOPAGO_MAX_INSTALLMENTS = "12"
    expect(getMercadoPagoConfig()).toEqual({
      accessToken: "APP_USR-test-token",
      webhookSecret: "firma-secreta",
      maxInstallments: 12,
    })
  })

  it("ignora cuotas fuera de rango y firma vacía", () => {
    process.env.MERCADOPAGO_MAX_INSTALLMENTS = "40"
    process.env.MERCADOPAGO_WEBHOOK_SECRET = "  "
    expect(getMercadoPagoConfig()).toMatchObject({ webhookSecret: null, maxInstallments: null })
  })
})

describe("buildMercadoPagoOrder", () => {
  it("detalla productos y envío; la suma es el total", () => {
    const body = buildMercadoPagoOrder(order(), "https://tiendaonestar.com", "tok-1", 6)
    expect(body).toMatchObject({
      type: "online",
      processing_mode: "manual",
      capture_mode: "automatic_async",
      external_reference: "cmxjot06q1llbnm0119xz2ze7",
      total_amount: "409000",
      payer: { email: "cliente@example.com", first_name: "Juan", last_name: "Pablo Vargas Toro" },
      config: { online: { auto_return: "all" }, payment_method: { max_installments: 6 } },
    })
    expect(body.items).toEqual([
      { title: "TENIS CONVERSE CHUCK TAYLOR 70S NEGRA", quantity: 1, unit_price: "399000", external_code: "162058C_8" },
      { title: "Envío", quantity: 1, unit_price: "10000" },
    ])
    const sum = body.items.reduce((acc, item) => acc + Number(item.unit_price) * item.quantity, 0)
    expect(String(sum)).toBe(body.total_amount)
  })

  it("las URL de regreso llevan pedido, token y pasarela", () => {
    const body = buildMercadoPagoOrder(order(), "https://tiendaonestar.com", "tok-1")
    const success = new URL(body.config.online.success_url)
    expect(success.pathname).toBe("/checkout/success")
    expect(success.searchParams.get("orderId")).toBe("cmxjot06q1llbnm0119xz2ze7")
    expect(success.searchParams.get("token")).toBe("tok-1")
    expect(success.searchParams.get("pasarela")).toBe("mercadopago")
    expect(new URL(body.config.online.failure_url).searchParams.get("estado")).toBe("rechazado")
    expect(body.config.payment_method).toBeUndefined()
  })

  it("con descuento (los ítems superan el total) manda una sola línea con el total", () => {
    const body = buildMercadoPagoOrder(order({ total: 359100 }), "https://tiendaonestar.com", undefined)
    expect(body.items).toEqual([{ title: "Pedido One Star #19XZ2ZE7", quantity: 1, unit_price: "359100" }])
    expect(new URL(body.config.online.success_url).searchParams.has("token")).toBe(false)
  })

  it("sin ítems guardados también manda una sola línea", () => {
    const body = buildMercadoPagoOrder(order({ items: [], customerName: null }), "https://tiendaonestar.com", undefined)
    expect(body.items).toHaveLength(1)
    expect(body.payer).toEqual({ email: "cliente@example.com" })
  })
})

describe("isMercadoPagoCheckoutUrl", () => {
  it("solo acepta https en dominios de Mercado Pago", () => {
    expect(isMercadoPagoCheckoutUrl("https://www.mercadopago.com.co/checkout/v1/redirect?order_id=ORD1")).toBe(true)
    expect(isMercadoPagoCheckoutUrl("https://sandbox.mercadopago.com.co/checkout")).toBe(true)
    expect(isMercadoPagoCheckoutUrl("http://www.mercadopago.com.co/checkout")).toBe(false)
    expect(isMercadoPagoCheckoutUrl("https://mercadopago.com.co.evil.test/x")).toBe(false)
    expect(isMercadoPagoCheckoutUrl("no es url")).toBe(false)
    expect(isMercadoPagoCheckoutUrl(undefined)).toBe(false)
  })
})

describe("createMercadoPagoOrder", () => {
  const body = buildMercadoPagoOrder(order(), "https://tiendaonestar.com", undefined)

  it("crea la order con token e idempotencia y devuelve checkout_url", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(201, { id: "ORD01ABC", checkout_url: "https://www.mercadopago.com.co/checkout/v1/redirect?order_id=ORD01ABC" })
    )
    const result = await createMercadoPagoOrder(body)
    expect(result).toEqual({
      ok: true,
      mpOrderId: "ORD01ABC",
      checkoutUrl: "https://www.mercadopago.com.co/checkout/v1/redirect?order_id=ORD01ABC",
    })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("https://api.mercadopago.com/v1/orders")
    expect(init.method).toBe("POST")
    expect(init.headers.Authorization).toBe("Bearer APP_USR-test-token")
    expect(init.headers["X-Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/)
    expect(JSON.parse(init.body)).toMatchObject({ external_reference: "cmxjot06q1llbnm0119xz2ze7" })
  })

  it("sin configuración no llama a Mercado Pago", async () => {
    delete process.env.MERCADOPAGO_ACCESS_TOKEN
    expect(await createMercadoPagoOrder(body)).toEqual({ ok: false, reason: "not_configured" })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("un 4xx es solicitud rechazada y no registra datos del cliente", async () => {
    fetchMock.mockResolvedValue(jsonResponse(400, { errors: [{ code: "invalid_total_amount", message: "cliente@example.com" }] }))
    expect(await createMercadoPagoOrder(body)).toEqual({ ok: false, reason: "rejected_request" })
    const logged = (console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls.flat().join(" ")
    expect(logged).toContain("invalid_total_amount")
    expect(logged).not.toContain("cliente@example.com")
  })

  it("un 5xx, un error de red o una URL ajena son no disponible", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(500, {}))
    expect(await createMercadoPagoOrder(body)).toEqual({ ok: false, reason: "unavailable" })
    fetchMock.mockRejectedValueOnce(new Error("timeout"))
    expect(await createMercadoPagoOrder(body)).toEqual({ ok: false, reason: "unavailable" })
    fetchMock.mockResolvedValueOnce(jsonResponse(201, { id: "ORD01", checkout_url: "https://evil.test/pay" }))
    expect(await createMercadoPagoOrder(body)).toEqual({ ok: false, reason: "unavailable" })
  })
})

describe("fetchMercadoPagoOrder", () => {
  it("consulta la order y normaliza los campos", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        id: "ORD01ABC",
        status: "processed",
        status_detail: "accredited",
        external_reference: "order_123456",
        total_amount: "409000.00",
        total_paid_amount: "409000.00",
      })
    )
    expect(await fetchMercadoPagoOrder("ORD01ABC")).toEqual({
      id: "ORD01ABC",
      status: "processed",
      statusDetail: "accredited",
      externalReference: "order_123456",
      totalAmount: "409000.00",
      totalPaidAmount: "409000.00",
    })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.mercadopago.com/v1/orders/ORD01ABC")
  })

  it("id inválido, sin configuración, HTTP de error o error de red devuelven null", async () => {
    expect(await fetchMercadoPagoOrder("../x")).toBeNull()
    delete process.env.MERCADOPAGO_ACCESS_TOKEN
    expect(await fetchMercadoPagoOrder("ORD01")).toBeNull()
    process.env.MERCADOPAGO_ACCESS_TOKEN = "APP_USR-test-token"
    fetchMock.mockResolvedValueOnce(jsonResponse(404, {}))
    expect(await fetchMercadoPagoOrder("ORD01")).toBeNull()
    fetchMock.mockRejectedValueOnce(new Error("red"))
    expect(await fetchMercadoPagoOrder("ORD01")).toBeNull()
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { status: "processed" }))
    expect(await fetchMercadoPagoOrder("ORD01")).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
})

describe("estados", () => {
  it("traduce el estado de la order al código de pago", () => {
    expect(mercadoPagoStatusToPaymentCode("processed")).toBe("1")
    expect(mercadoPagoStatusToPaymentCode("failed")).toBe("2")
    expect(mercadoPagoStatusToPaymentCode("canceled")).toBe("9")
    expect(mercadoPagoStatusToPaymentCode("expired")).toBe("9")
    expect(mercadoPagoStatusToPaymentCode("created")).toBe("3")
    expect(mercadoPagoStatusToPaymentCode("action_required")).toBe("3")
    expect(mercadoPagoStatusToPaymentCode("refunded")).toBe("3")
  })

  const base = {
    id: "ORD01ABC",
    status: "processed",
    statusDetail: "accredited",
    externalReference: "order_123456",
    totalAmount: "409000.00",
    totalPaidAmount: "409000.00",
  }

  it("aprobado usa lo efectivamente pagado", () => {
    expect(mercadoPagoOrderToNotification({ ...base, totalPaidAmount: "1000.00" })).toEqual({
      orderId: "order_123456",
      refPayco: "ORD01ABC",
      amount: "1000.00",
      codResponse: "1",
      paymentMethod: "mercadopago",
    })
  })

  it("no aprobado usa el total; sin referencia válida devuelve null", () => {
    expect(mercadoPagoOrderToNotification({ ...base, status: "failed" })).toMatchObject({ amount: "409000.00", codResponse: "2" })
    expect(
      mercadoPagoOrderToNotification({ ...base, status: "failed", statusDetail: "cc_rejected_insufficient_amount" }),
    ).toMatchObject({ reason: "cc_rejected_insufficient_amount" })
    expect(mercadoPagoOrderToNotification({ ...base, externalReference: "" })).toBeNull()
  })

  it("un reembolso no cambia el pedido y queda registrado", () => {
    expect(mercadoPagoOrderToNotification({ ...base, status: "refunded" })).toMatchObject({ codResponse: "3" })
    expect(console.error).toHaveBeenCalled()
  })
})

describe("verifyMercadoPagoSignature", () => {
  function sign(manifest: string, secret = "firma-secreta") {
    return createHmac("sha256", secret).update(manifest).digest("hex")
  }

  it("acepta la firma del manifest id;request-id;ts con el id en minúsculas", () => {
    const v1 = sign("id:ord01abc;request-id:req-1;ts:1704908010;")
    expect(
      verifyMercadoPagoSignature({ xSignature: `ts=1704908010,v1=${v1}`, xRequestId: "req-1", dataId: "ORD01ABC" })
    ).toBe(true)
  })

  it("omite del manifest las partes que no llegan", () => {
    const v1 = sign("id:ord01abc;ts:1704908010;")
    expect(
      verifyMercadoPagoSignature({ xSignature: `ts=1704908010, v1=${v1}`, xRequestId: null, dataId: "ORD01ABC" })
    ).toBe(true)
  })

  it("rechaza firma alterada, otro secreto, o header incompleto", () => {
    const v1 = sign("id:ord01abc;request-id:req-1;ts:1704908010;", "otro")
    expect(verifyMercadoPagoSignature({ xSignature: `ts=1704908010,v1=${v1}`, xRequestId: "req-1", dataId: "ORD01ABC" })).toBe(false)
    expect(verifyMercadoPagoSignature({ xSignature: "ts=1704908010", xRequestId: "req-1", dataId: "ORD01ABC" })).toBe(false)
    expect(verifyMercadoPagoSignature({ xSignature: null, xRequestId: "req-1", dataId: "ORD01ABC" })).toBe(false)
  })

  it("sin firma secreta configurada devuelve null", () => {
    delete process.env.MERCADOPAGO_WEBHOOK_SECRET
    expect(verifyMercadoPagoSignature({ xSignature: "ts=1,v1=abc", xRequestId: "r", dataId: "x" })).toBeNull()
  })
})
