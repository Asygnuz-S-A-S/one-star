import { describe, expect, it, vi, beforeEach, afterEach } from "vitest"
import * as crypto from "crypto"

vi.mock("server-only", () => ({}))

import {
  EpaycoStatus,
  verifyEpaycoSignature,
  type EpaycoWebhookPayload,
} from "../epayco.service"

const CUSTOMER_ID = "123456"
const PRIVATE_KEY = "clave-privada-de-prueba"

const basePayload: Omit<EpaycoWebhookPayload, "x_signature"> = {
  x_ref_payco: "987654321",
  x_transaction_id: "tx-0001",
  x_amount: "150000.00",
  x_currency_code: "COP",
  x_cod_response: "1",
  x_transaction_state: "Aceptada",
  x_invoice: "order-abc",
}

/** Firma tal como la calcula ePayco al llamar la confirmation_url. */
function signLikeEpayco(payload: Omit<EpaycoWebhookPayload, "x_signature">): string {
  return crypto
    .createHash("sha256")
    .update(
      `${CUSTOMER_ID}^${PRIVATE_KEY}^${payload.x_ref_payco}^${payload.x_transaction_id}^${payload.x_amount}^${payload.x_currency_code}`
    )
    .digest("hex")
}

describe("verifyEpaycoSignature", () => {
  beforeEach(() => {
    process.env.EPAYCO_CUSTOMER_ID = CUSTOMER_ID
    process.env.EPAYCO_PRIVATE_KEY = PRIVATE_KEY
  })

  afterEach(() => {
    delete process.env.EPAYCO_CUSTOMER_ID
    delete process.env.EPAYCO_PRIVATE_KEY
  })

  it("acepta la firma SHA256 que envía ePayco", () => {
    const payload = { ...basePayload, x_signature: signLikeEpayco(basePayload) }

    expect(verifyEpaycoSignature(payload)).toBe(true)
  })

  it("produce un digest de 64 caracteres hexadecimales, no de 32", () => {
    // Blindaje contra la regresión que lo calculaba con MD5: el digest medía 32
    // caracteres, nunca coincidía con el de ePayco y todos los pagos legítimos
    // quedaban rechazados con 401.
    const signature = signLikeEpayco(basePayload)

    expect(signature).toHaveLength(64)
    expect(verifyEpaycoSignature({ ...basePayload, x_signature: signature })).toBe(true)
  })

  it("rechaza una firma MD5 con los mismos datos", () => {
    const md5Signature = crypto
      .createHash("md5")
      .update(
        `${CUSTOMER_ID}^${PRIVATE_KEY}^${basePayload.x_ref_payco}^${basePayload.x_transaction_id}^${basePayload.x_amount}^${basePayload.x_currency_code}`
      )
      .digest("hex")

    expect(verifyEpaycoSignature({ ...basePayload, x_signature: md5Signature })).toBe(false)
  })

  it("rechaza el pago si el monto fue manipulado tras firmar", () => {
    const signature = signLikeEpayco(basePayload)

    expect(
      verifyEpaycoSignature({ ...basePayload, x_amount: "1.00", x_signature: signature })
    ).toBe(false)
  })

  it("rechaza el pago si la moneda fue manipulada tras firmar", () => {
    const signature = signLikeEpayco(basePayload)

    expect(
      verifyEpaycoSignature({ ...basePayload, x_currency_code: "USD", x_signature: signature })
    ).toBe(false)
  })

  it("rechaza cuando falta la firma", () => {
    expect(verifyEpaycoSignature({ ...basePayload })).toBe(false)
  })

  it("rechaza cuando no hay credenciales configuradas", () => {
    delete process.env.EPAYCO_PRIVATE_KEY
    const payload = { ...basePayload, x_signature: signLikeEpayco(basePayload) }

    expect(verifyEpaycoSignature(payload)).toBe(false)
  })

  it("rechaza una firma emitida con la llave privada de otro comercio", () => {
    const signature = crypto
      .createHash("sha256")
      .update(
        `${CUSTOMER_ID}^llave-de-otro-comercio^${basePayload.x_ref_payco}^${basePayload.x_transaction_id}^${basePayload.x_amount}^${basePayload.x_currency_code}`
      )
      .digest("hex")

    expect(verifyEpaycoSignature({ ...basePayload, x_signature: signature })).toBe(false)
  })

  it("rechaza una firma de longitud distinta sin reventar la comparación", () => {
    // timingSafeEqual lanza si los buffers no miden lo mismo: la guarda de
    // longitud debe atajarlo antes de llamarlo.
    expect(() =>
      verifyEpaycoSignature({ ...basePayload, x_signature: "abc" })
    ).not.toThrow()
    expect(verifyEpaycoSignature({ ...basePayload, x_signature: "abc" })).toBe(false)
  })

  it("rechaza cuando falta el identificador de comercio", () => {
    delete process.env.EPAYCO_CUSTOMER_ID

    expect(
      verifyEpaycoSignature({ ...basePayload, x_signature: signLikeEpayco(basePayload) })
    ).toBe(false)
  })
})

describe("EpaycoStatus", () => {
  it("mantiene los códigos de respuesta que documenta ePayco", () => {
    expect(EpaycoStatus).toEqual({
      ACCEPTED: "1",
      REJECTED: "2",
      PENDING: "3",
      FAILED: "4",
      EXPIRED: "9",
      ABANDONED: "10",
      CANCELLED: "11",
    })
  })
})

import { fetchEpaycoTransaction, parseEpaycoWebhookPayload } from "../epayco.service"

describe("parseEpaycoWebhookPayload", () => {
  function form(fields: Record<string, string>): FormData {
    const data = new FormData()
    for (const [key, value] of Object.entries(fields)) data.set(key, value)
    return data
  }

  it("conserva la marca de transacción de pruebas", () => {
    expect(parseEpaycoWebhookPayload(form({ x_test_request: "TRUE" })).x_test_request).toBe("TRUE")
  })

  it("lee la factura desde x_id_invoice, que es lo que envía ePayco", () => {
    // ePayco nunca envía `x_invoice`; leerlo dejaba el webhook en 400 para
    // todas las confirmaciones y ningún pedido llegaba a PAID.
    const payload = parseEpaycoWebhookPayload(
      form({ x_id_invoice: "order-abc", x_ref_payco: "123", x_cod_response: "1" })
    )

    expect(payload.x_invoice).toBe("order-abc")
    expect(payload.x_ref_payco).toBe("123")
    expect(payload.x_cod_response).toBe("1")
  })

  it("acepta x_id_factura y x_invoice como alternativas", () => {
    expect(parseEpaycoWebhookPayload(form({ x_id_factura: "f-1" })).x_invoice).toBe("f-1")
    expect(parseEpaycoWebhookPayload(form({ x_invoice: "i-1" })).x_invoice).toBe("i-1")
  })

  it("prefiere x_id_invoice cuando llegan varios", () => {
    const payload = parseEpaycoWebhookPayload(
      form({ x_id_invoice: "oficial", x_id_factura: "vieja", x_invoice: "propia" })
    )

    expect(payload.x_invoice).toBe("oficial")
  })

  it("devuelve cadenas vacías para los campos ausentes", () => {
    const payload = parseEpaycoWebhookPayload(form({}))

    expect(payload).toEqual({
      x_ref_payco: "",
      x_transaction_id: "",
      x_amount: "",
      x_currency_code: "",
      x_cod_response: "",
      x_transaction_state: "",
      x_invoice: "",
      x_signature: "",
      x_test_request: "",
      x_response_reason_text: "",
    })
  })
})

import { parseEpaycoNotificationBody } from "../epayco.service"

describe("parseEpaycoNotificationBody", () => {
  const fields = { x_id_invoice: "order-abc", x_ref_payco: "123", x_amount: "150000.00" }

  it("lee un formulario urlencoded", async () => {
    const parsed = await parseEpaycoNotificationBody({
      contentType: "application/x-www-form-urlencoded",
      body: new URLSearchParams(fields).toString(),
    })

    expect(parsed.format).toBe("urlencoded")
    expect(parseEpaycoWebhookPayload(parsed.fields).x_invoice).toBe("order-abc")
    expect(parsed.fieldNames).toEqual(["x_id_invoice", "x_ref_payco", "x_amount"])
  })

  it("lee JSON y convierte números a texto sin tocar el formato", async () => {
    const parsed = await parseEpaycoNotificationBody({
      contentType: "application/json",
      body: JSON.stringify({ ...fields, x_cod_response: 1, x_test_request: false }),
    })

    const payload = parseEpaycoWebhookPayload(parsed.fields)
    expect(parsed.format).toBe("json")
    expect(payload.x_amount).toBe("150000.00")
    expect(payload.x_cod_response).toBe("1")
    expect(payload.x_test_request).toBe("false")
  })

  it("ignora objetos y nulos dentro del JSON", async () => {
    const parsed = await parseEpaycoNotificationBody({
      contentType: "application/json",
      body: JSON.stringify({ ...fields, x_extra: { a: 1 }, x_null: null }),
    })

    expect(parsed.fields.get("x_extra")).toBeNull()
    expect(parsed.fields.get("x_null")).toBeNull()
  })

  it("un JSON que no es objeto queda como ilegible", async () => {
    const parsed = await parseEpaycoNotificationBody({ contentType: "application/json", body: "[1,2]" })

    expect(parsed.format).toBe("unreadable")
    expect(parsed.fieldNames).toEqual([])
  })

  it("un multipart roto no lanza", async () => {
    const parsed = await parseEpaycoNotificationBody({
      contentType: "multipart/form-data; boundary=xyz",
      body: "esto no es multipart",
    })

    expect(parsed.format).toBe("unreadable")
  })

  it("un cuerpo vacío sin query queda vacío", async () => {
    const parsed = await parseEpaycoNotificationBody({ contentType: null, body: "   " })

    expect(parsed.format).toBe("empty")
    expect(parseEpaycoWebhookPayload(parsed.fields).x_invoice).toBe("")
  })

  it("un texto sin forma reconocible no se interpreta", async () => {
    const parsed = await parseEpaycoNotificationBody({ contentType: "text/plain", body: "hola" })

    expect(parsed.format).toBe("unreadable")
    expect(parsed.fieldNames).toEqual([])
  })

  it("la query solo se usa si el cuerpo no trae campos x_*", async () => {
    const parsed = await parseEpaycoNotificationBody({
      contentType: "application/json",
      body: JSON.stringify(fields),
      query: new URLSearchParams({ x_id_invoice: "otra" }),
    })

    expect(parsed.format).toBe("json")
    expect(parsed.fields.get("x_id_invoice")).toBe("order-abc")
  })

  it("recorta la lista de nombres para el registro", async () => {
    const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`campo_${i}_${"x".repeat(60)}`, "v"]))
    const parsed = await parseEpaycoNotificationBody({ contentType: "application/json", body: JSON.stringify(many) })

    expect(parsed.fieldNames).toHaveLength(40)
    expect(parsed.fieldNames.every((name) => name.length <= 40)).toBe(true)
  })
})

describe("fetchEpaycoTransaction", () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const okResponse = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

  it("consulta el endpoint público de validación y normaliza la respuesta", async () => {
    fetchMock.mockResolvedValue(
      okResponse({
        success: true,
        data: {
          x_ref_payco: 987654321,
          x_transaction_id: "tx-1",
          x_id_invoice: "order-abc",
          x_amount: 150000,
          x_currency_code: "COP",
          x_cod_response: 1,
          x_transaction_state: "Aceptada",
        },
      })
    )

    const tx = await fetchEpaycoTransaction("987654321")

    expect(fetchMock).toHaveBeenCalledWith(
      "https://secure.epayco.co/validation/v1/reference/987654321",
      expect.objectContaining({ cache: "no-store" })
    )
    expect(tx).toEqual({
      refPayco: "987654321",
      transactionId: "tx-1",
      invoice: "order-abc",
      amount: "150000",
      currencyCode: "COP",
      codResponse: "1",
      transactionState: "Aceptada",
      testRequest: "",
      responseReason: "",
    })
  })

  it("conserva el motivo del rechazo que da ePayco", async () => {
    fetchMock.mockResolvedValue(
      okResponse({
        success: true,
        data: {
          x_ref_payco: "123456",
          x_id_invoice: "order-abc",
          x_amount: "150000",
          x_cod_response: 2,
          x_transaction_state: "Rechazada",
          x_response_reason_text: "Fondos Insuficientes",
        },
      })
    )

    const tx = await fetchEpaycoTransaction("123456")

    expect(tx?.responseReason).toBe("Fondos Insuficientes")
  })

  it("devuelve null cuando ePayco responde success=false", async () => {
    fetchMock.mockResolvedValue(okResponse({ success: false }))

    expect(await fetchEpaycoTransaction("987654321")).toBeNull()
  })

  it("devuelve null ante un HTTP no exitoso", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })

    expect(await fetchEpaycoTransaction("987654321")).toBeNull()
  })

  it("devuelve null si la red falla, sin lanzar", async () => {
    fetchMock.mockRejectedValue(new Error("timeout"))

    await expect(fetchEpaycoTransaction("987654321")).resolves.toBeNull()
  })

  it("no consulta referencias con formato inválido", async () => {
    expect(await fetchEpaycoTransaction("../otra-cosa")).toBeNull()
    expect(await fetchEpaycoTransaction("")).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
