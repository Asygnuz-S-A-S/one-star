import { beforeEach, describe, expect, it, vi } from "vitest"
import * as crypto from "crypto"

vi.mock("server-only", () => ({}))

const mocks = vi.hoisted(() => ({
  applyPaymentNotification: vi.fn(),
  linkOrderToLead: vi.fn(),
}))

vi.mock("@/server/services/payment.service", () => ({
  applyWebhookPaymentNotification: mocks.applyPaymentNotification,
}))

vi.mock("@/server/services/lead.service", () => ({
  linkOrderToLead: mocks.linkOrderToLead,
}))

import { GET, POST } from "./route"
import { LEAD_COOKIE_NAME, signLeadCookieValue } from "@/lib/lead-cookie"
import type { NextRequest } from "next/server"

const CUSTOMER_ID = "123456"
const PRIVATE_KEY = "clave-privada"

function sign(fields: Record<string, string>): string {
  return crypto
    .createHash("sha256")
    .update(
      `${CUSTOMER_ID}^${PRIVATE_KEY}^${fields.x_ref_payco}^${fields.x_transaction_id}^${fields.x_amount}^${fields.x_currency_code}`
    )
    .digest("hex")
}

/** Formulario tal como lo envía ePayco a la URL de confirmación. */
function epaycoForm(overrides: Record<string, string> = {}): Record<string, string> {
  const fields: Record<string, string> = {
    x_ref_payco: "987654321",
    x_transaction_id: "tx-1",
    x_amount: "150000.00",
    x_currency_code: "COP",
    x_cod_response: "1",
    x_transaction_state: "Aceptada",
    x_id_invoice: "order-abc",
    ...overrides,
  }
  return { ...fields, x_signature: fields.x_signature ?? sign(fields) }
}

function request(
  fields: Record<string, string>,
  extraHeaders: Record<string, string> = {}
): NextRequest {
  const body = new URLSearchParams(fields)
  return new Request("http://localhost/api/epayco/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...extraHeaders,
    },
    body,
  }) as unknown as NextRequest
}

describe("POST /api/epayco/webhook", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv("EPAYCO_CUSTOMER_ID", CUSTOMER_ID)
    vi.stubEnv("EPAYCO_PRIVATE_KEY", PRIVATE_KEY)
    vi.stubEnv("AUTH_SECRET", "test-secret")
    vi.stubEnv("NODE_ENV", "test")
    vi.spyOn(console, "info").mockImplementation(() => {})
    mocks.applyPaymentNotification.mockResolvedValue({
      outcome: "paid",
      order: { id: "order-abc", customerPhone: "3001234567" },
    })
    mocks.linkOrderToLead.mockResolvedValue({ id: "lead_1", stage: "COMPRO" })
  })

  it("acepta el formulario real de ePayco (x_id_invoice), aplica el pago y avanza el lead a COMPRO", async () => {
    const signedCookie = signLeadCookieValue("lead_cookie_1")
    const response = await POST(
      request(epaycoForm(), { cookie: `${LEAD_COOKIE_NAME}=${signedCookie}` })
    )

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ received: true, outcome: "paid" })
    expect(mocks.applyPaymentNotification).toHaveBeenCalledWith({
      orderId: "order-abc",
      refPayco: "987654321",
      amount: "150000.00",
      codResponse: "1",
      testRequest: "",
    })
    expect(mocks.linkOrderToLead).toHaveBeenCalledWith("order-abc", {
      leadId: "lead_cookie_1",
      waPhone: "3001234567",
      advanceToStage: "COMPRO",
    })
  })

  it("no falla el webhook si el lead no existe o si linkOrderToLead lanza error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.linkOrderToLead.mockRejectedValueOnce(new Error("lead db timeout"))

    const response = await POST(request(epaycoForm()))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ received: true, outcome: "paid" })
  })

  it("responde 400 si no llega la factura", async () => {
    const fields = epaycoForm()
    delete (fields as Record<string, string>).x_id_invoice

    const response = await POST(request(fields))

    expect(response.status).toBe(400)
    expect(mocks.applyPaymentNotification).not.toHaveBeenCalled()
  })

  it("rechaza con 401 una firma inválida", async () => {
    const response = await POST(request(epaycoForm({ x_signature: "0".repeat(64) })))

    expect(response.status).toBe(401)
    expect(mocks.applyPaymentNotification).not.toHaveBeenCalled()
  })

  it("responde 404 si el pedido no existe", async () => {
    mocks.applyPaymentNotification.mockResolvedValue({ outcome: "order_not_found", order: null })

    const response = await POST(request(epaycoForm()))

    expect(response.status).toBe(404)
  })

  it("responde 409 si el servicio no pudo confirmar la notificación con ePayco", async () => {
    mocks.applyPaymentNotification.mockResolvedValue({
      outcome: "verification_failed",
      order: null,
      verification: "rejected",
    })

    const response = await POST(request(epaycoForm()))

    expect(response.status).toBe(409)
    expect(mocks.linkOrderToLead).not.toHaveBeenCalled()
  })

  it("responde 200 en desenlaces que no deben reintentarse", async () => {
    mocks.applyPaymentNotification.mockResolvedValue({ outcome: "amount_mismatch", order: {} })

    const response = await POST(request(epaycoForm()))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({ outcome: "amount_mismatch" })
  })

  it("falla cerrado sin credenciales fuera del modo de pruebas", async () => {
    vi.stubEnv("EPAYCO_CUSTOMER_ID", "")
    vi.stubEnv("EPAYCO_PRIVATE_KEY", "")
    vi.stubEnv("NEXT_PUBLIC_EPAYCO_TEST", "false")
    vi.spyOn(console, "error").mockImplementation(() => {})

    const response = await POST(request(epaycoForm()))

    expect(response.status).toBe(503)
  })

  it("responde 500 si el servicio de pagos lanza", async () => {
    mocks.applyPaymentNotification.mockRejectedValue(new Error("db caída"))
    vi.spyOn(console, "error").mockImplementation(() => {})

    const response = await POST(request(epaycoForm()))

    expect(response.status).toBe(500)
  })
})

/** Petición con cuerpo crudo y el Content-Type que se quiera (o ninguno). */
function rawRequest(
  body: BodyInit | null,
  contentType: string | null,
  url = "http://localhost/api/epayco/webhook"
): NextRequest {
  const headers: Record<string, string> = {}
  if (contentType) headers["content-type"] = contentType
  return new Request(url, { method: "POST", headers, body }) as unknown as NextRequest
}

function stubCredentials() {
  vi.clearAllMocks()
  vi.stubEnv("EPAYCO_CUSTOMER_ID", CUSTOMER_ID)
  vi.stubEnv("EPAYCO_PRIVATE_KEY", PRIVATE_KEY)
  vi.stubEnv("AUTH_SECRET", "test-secret")
  vi.stubEnv("NODE_ENV", "test")
  vi.spyOn(console, "info").mockImplementation(() => {})
  mocks.applyPaymentNotification.mockResolvedValue({ outcome: "paid", order: { id: "order-abc" } })
  mocks.linkOrderToLead.mockResolvedValue({ id: "lead_1", stage: "COMPRO" })
}

const expectedNotification = {
  orderId: "order-abc",
  refPayco: "987654321",
  amount: "150000.00",
  codResponse: "1",
  testRequest: "",
}

describe("POST /api/epayco/webhook — formatos del checkout v2", () => {
  beforeEach(stubCredentials)

  it("acepta JSON con los mismos campos x_* (antes respondía 500)", async () => {
    const response = await POST(rawRequest(JSON.stringify(epaycoForm()), "application/json"))

    expect(response.status).toBe(200)
    expect(mocks.applyPaymentNotification).toHaveBeenCalledWith(expectedNotification)
  })

  it("acepta JSON con charset y valores numéricos", async () => {
    const body = { ...epaycoForm(), x_cod_response: 1 }
    const response = await POST(rawRequest(JSON.stringify(body), "application/json; charset=utf-8"))

    expect(response.status).toBe(200)
    expect(mocks.applyPaymentNotification).toHaveBeenCalledWith(expectedNotification)
  })

  it("acepta JSON con los campos envueltos en `data`", async () => {
    const response = await POST(
      rawRequest(JSON.stringify({ success: true, data: epaycoForm() }), "application/json")
    )

    expect(response.status).toBe(200)
    expect(mocks.applyPaymentNotification).toHaveBeenCalledWith(expectedNotification)
  })

  it("acepta multipart/form-data", async () => {
    const form = new FormData()
    for (const [key, value] of Object.entries(epaycoForm())) form.append(key, value)
    // Sin Content-Type explícito: Request arma el boundary del multipart.
    const response = await POST(
      new Request("http://localhost/api/epayco/webhook", { method: "POST", body: form }) as unknown as NextRequest
    )

    expect(response.status).toBe(200)
    expect(mocks.applyPaymentNotification).toHaveBeenCalledWith(expectedNotification)
  })

  it("reconoce un formulario aunque llegue sin Content-Type", async () => {
    const response = await POST(rawRequest(new URLSearchParams(epaycoForm()).toString(), null))

    expect(response.status).toBe(200)
    expect(mocks.applyPaymentNotification).toHaveBeenCalledWith(expectedNotification)
  })

  it("reconoce JSON aunque llegue como text/plain", async () => {
    const response = await POST(rawRequest(JSON.stringify(epaycoForm()), "text/plain"))

    expect(response.status).toBe(200)
    expect(mocks.applyPaymentNotification).toHaveBeenCalledWith(expectedNotification)
  })

  it("si el cuerpo viene vacío, lee los campos de la URL", async () => {
    const query = new URLSearchParams(epaycoForm()).toString()
    const response = await POST(rawRequest(null, null, `http://localhost/api/epayco/webhook?${query}`))

    expect(response.status).toBe(200)
    expect(mocks.applyPaymentNotification).toHaveBeenCalledWith(expectedNotification)
  })

  it("la firma se exige igual en JSON: un monto alterado se rechaza con 401", async () => {
    const tampered = { ...epaycoForm(), x_amount: "1.00" }
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    const response = await POST(rawRequest(JSON.stringify(tampered), "application/json"))

    expect(response.status).toBe(401)
    expect(mocks.applyPaymentNotification).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledWith(
      "[epayco/webhook] Firma inválida: notificación rechazada",
      expect.objectContaining({
        contentType: "application/json",
        formato: "json",
        campos: expect.arrayContaining(["x_ref_payco", "x_amount", "x_signature"]),
        factura: "order-abc",
        firma: "64 caracteres",
      })
    )
  })

  it("el registro de una firma inválida no lleva valores, firma ni llaves", async () => {
    const fields = epaycoForm({ x_signature: "f".repeat(64) })
    const withPii = { ...fields, x_customer_email: "cliente@correo.com", x_customer_phone: "3001234567" }
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    await POST(rawRequest(JSON.stringify(withPii), "application/json"))

    const logged = JSON.stringify(errorSpy.mock.calls)
    expect(logged).toContain("x_customer_email")
    expect(logged).not.toContain("cliente@correo.com")
    expect(logged).not.toContain("3001234567")
    expect(logged).not.toContain("f".repeat(64))
    expect(logged).not.toContain(PRIVATE_KEY)
    expect(logged).not.toContain("150000.00")
  })

  it("un JSON roto responde 400 y registra el tipo de contenido, no el cuerpo", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    const response = await POST(rawRequest('{"x_id_invoice": "order-abc", roto', "application/json"))

    expect(response.status).toBe(400)
    expect(mocks.applyPaymentNotification).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledWith(
      "[epayco/webhook] Notificación sin factura (x_id_invoice): no se pudo leer",
      expect.objectContaining({ contentType: "application/json", formato: "unreadable", campos: [] })
    )
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain("order-abc")
  })

  it("un cuerpo sin campos de ePayco responde 400 y registra los nombres de campo", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    const response = await POST(
      rawRequest(JSON.stringify({ evento: "pago", referencia: "123" }), "application/json")
    )

    expect(response.status).toBe(400)
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining("Notificación sin factura"),
      expect.objectContaining({ formato: "json", campos: ["evento", "referencia"] })
    )
  })

  it("mantiene el control de monto del servicio: monto distinto no paga y responde 200", async () => {
    mocks.applyPaymentNotification.mockResolvedValue({ outcome: "amount_mismatch", order: {} })

    const response = await POST(rawRequest(JSON.stringify(epaycoForm()), "application/json"))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({ outcome: "amount_mismatch" })
    expect(mocks.linkOrderToLead).not.toHaveBeenCalled()
  })

  it("sin credenciales sigue fallando cerrado aunque llegue JSON", async () => {
    vi.stubEnv("EPAYCO_CUSTOMER_ID", "")
    vi.stubEnv("EPAYCO_PRIVATE_KEY", "")
    vi.stubEnv("NEXT_PUBLIC_EPAYCO_TEST", "false")
    vi.spyOn(console, "error").mockImplementation(() => {})

    const response = await POST(rawRequest(JSON.stringify(epaycoForm()), "application/json"))

    expect(response.status).toBe(503)
    expect(mocks.applyPaymentNotification).not.toHaveBeenCalled()
  })
})

describe("GET /api/epayco/webhook", () => {
  beforeEach(stubCredentials)

  function getRequest(query = ""): NextRequest {
    return new Request(`http://localhost/api/epayco/webhook${query}`) as unknown as NextRequest
  }

  it("responde ok para la verificación de disponibilidad", async () => {
    const response = await GET(getRequest())
    await expect(response.json()).resolves.toEqual({ status: "ok" })
    expect(mocks.applyPaymentNotification).not.toHaveBeenCalled()
  })

  it("procesa una confirmación por GET con la misma firma", async () => {
    const response = await GET(getRequest(`?${new URLSearchParams(epaycoForm()).toString()}`))

    expect(response.status).toBe(200)
    expect(mocks.applyPaymentNotification).toHaveBeenCalledWith(expectedNotification)
  })

  it("rechaza una confirmación por GET con firma inválida", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const response = await GET(
      getRequest(`?${new URLSearchParams(epaycoForm({ x_signature: "0".repeat(64) })).toString()}`)
    )

    expect(response.status).toBe(401)
    expect(mocks.applyPaymentNotification).not.toHaveBeenCalled()
  })
})
