import "server-only"
import * as crypto from "crypto"

export interface EpaycoWebhookPayload {
  x_ref_payco: string
  x_transaction_id: string
  x_amount: string
  x_currency_code: string
  /** 1 = Aceptada, 2 = Rechazada, 3 = Pendiente, 4 = Fallida */
  x_cod_response: string
  x_transaction_state: string
  /**
   * ID de nuestro pedido. Se envía a ePayco como `invoice` en `checkout.open()`
   * y ePayco lo devuelve como `x_id_invoice` (también `x_id_factura`).
   */
  x_invoice: string
  x_signature?: string
  /** "TRUE" cuando ePayco procesó la transacción en modo de pruebas. */
  x_test_request?: string
  /** Motivo en palabras de ePayco (p. ej. «Fondos Insuficientes»). Se guarda para medir rechazos. */
  x_response_reason_text?: string
}

/** Lo mínimo que un mapa de formulario necesita exponer para ser parseado. */
interface FormDataLike {
  get: (name: string) => FormDataEntryValue | null
}

function readField(formData: FormDataLike, ...names: string[]): string {
  for (const name of names) {
    const value = formData.get(name)
    if (value !== null && value !== undefined && String(value) !== "") {
      return String(value)
    }
  }
  return ""
}

/**
 * Normaliza el formulario que ePayco envía por POST a la URL de confirmación.
 *
 * ePayco NO envía un campo `x_invoice`: la factura viaja como `x_id_invoice`
 * (y `x_id_factura` en documentación antigua). Leer solo `x_invoice` hacía que
 * el webhook respondiera 400 "Missing invoice" para TODAS las confirmaciones
 * y ningún pedido pasara a PAID.
 */
export function parseEpaycoWebhookPayload(formData: FormDataLike): EpaycoWebhookPayload {
  return {
    x_ref_payco: readField(formData, "x_ref_payco"),
    x_transaction_id: readField(formData, "x_transaction_id"),
    x_amount: readField(formData, "x_amount"),
    x_currency_code: readField(formData, "x_currency_code"),
    x_cod_response: readField(formData, "x_cod_response"),
    x_transaction_state: readField(formData, "x_transaction_state"),
    x_invoice: readField(formData, "x_id_invoice", "x_id_factura", "x_invoice"),
    x_signature: readField(formData, "x_signature"),
    x_test_request: readField(formData, "x_test_request"),
    x_response_reason_text: readField(formData, "x_response_reason_text"),
  }
}

// ---------------------------------------------------------------------------
// Lectura del cuerpo de la notificación.
//
// El checkout clásico de ePayco manda la confirmación como formulario
// (application/x-www-form-urlencoded). El checkout nuevo (v2, Davipay) puede
// mandarla como JSON con los mismos campos x_*; antes el webhook solo leía
// formularios y un JSON terminaba en 500, sin pedido pagado. Aquí se acepta
// cualquiera de los formatos y se normaliza a la misma forma. La firma y el
// monto se siguen verificando igual de estricto después.
// ---------------------------------------------------------------------------

export type EpaycoBodyFormat = "json" | "urlencoded" | "multipart" | "query" | "empty" | "unreadable"

export interface ParsedEpaycoNotification {
  format: EpaycoBodyFormat
  fields: FormDataLike
  /** Nombres de los campos recibidos (nunca los valores), para el registro. */
  fieldNames: string[]
}

const MAX_LOGGED_FIELDS = 40

function fieldsFromEntries(entries: Iterable<[string, unknown]>): Map<string, string> {
  const map = new Map<string, string>()
  for (const [key, value] of entries) {
    if (map.has(key)) continue
    if (typeof value === "string") map.set(key, value)
    else if (typeof value === "number" || typeof value === "boolean") map.set(key, String(value))
  }
  return map
}

function hasEpaycoFields(map: Map<string, string>): boolean {
  for (const key of map.keys()) if (key.startsWith("x_")) return true
  return false
}

/** JSON con los campos arriba, o envueltos en `data` (como responde la consulta de ePayco). */
function fieldsFromJson(raw: string): Map<string, string> | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null
  const top = fieldsFromEntries(Object.entries(parsed))
  if (hasEpaycoFields(top)) return top
  const nested = (parsed as Record<string, unknown>).data
  if (typeof nested === "object" && nested !== null && !Array.isArray(nested)) {
    const inner = fieldsFromEntries(Object.entries(nested))
    if (hasEpaycoFields(inner)) return inner
  }
  return top
}

async function fieldsFromMultipart(raw: string, contentType: string): Promise<Map<string, string> | null> {
  try {
    const form = await new Response(raw, { headers: { "content-type": contentType } }).formData()
    return fieldsFromEntries(form.entries())
  } catch {
    return null
  }
}

function asFormDataLike(map: Map<string, string>): FormDataLike {
  return { get: (name: string) => map.get(name) ?? null }
}

/**
 * Lee la notificación según su `Content-Type` (JSON, formulario o multipart).
 * Sin tipo, prueba JSON y luego formulario. Si el cuerpo no trae ningún campo
 * `x_*`, usa los de la URL (algunas integraciones los mandan en la query).
 * Nunca lanza: si no entiende nada devuelve `unreadable` y campos vacíos.
 */
export async function parseEpaycoNotificationBody(input: {
  contentType: string | null
  body: string
  query?: URLSearchParams | null
}): Promise<ParsedEpaycoNotification> {
  const contentType = (input.contentType ?? "").toLowerCase()
  const raw = input.body ?? ""
  const trimmed = raw.trim()

  let format: EpaycoBodyFormat = "empty"
  let map: Map<string, string> | null = null

  if (trimmed.length > 0) {
    if (contentType.includes("json")) {
      format = "json"
      map = fieldsFromJson(trimmed)
    } else if (contentType.includes("multipart/form-data")) {
      format = "multipart"
      map = await fieldsFromMultipart(raw, input.contentType ?? "")
    } else if (contentType.includes("x-www-form-urlencoded")) {
      format = "urlencoded"
      map = fieldsFromEntries(new URLSearchParams(trimmed).entries())
    } else if (trimmed.startsWith("{")) {
      // Sin Content-Type (o uno genérico como text/plain): se reconoce por la forma.
      format = "json"
      map = fieldsFromJson(trimmed)
    } else if (trimmed.includes("=")) {
      format = "urlencoded"
      map = fieldsFromEntries(new URLSearchParams(trimmed).entries())
    }
    if (map === null) format = "unreadable"
  }

  if ((!map || !hasEpaycoFields(map)) && input.query) {
    const fromQuery = fieldsFromEntries(input.query.entries())
    if (hasEpaycoFields(fromQuery)) {
      format = "query"
      map = fromQuery
    }
  }

  const fields = map ?? new Map<string, string>()
  return {
    format,
    fields: asFormDataLike(fields),
    fieldNames: [...fields.keys()].slice(0, MAX_LOGGED_FIELDS).map((name) => name.slice(0, 40)),
  }
}

/**
 * Verifica la firma del webhook de ePayco.
 * Fórmula: SHA256(customerId^privateKey^ref_payco^transaction_id^amount^currency)
 *
 * El algoritmo es SHA256, no MD5: ePayco envía `x_signature` como 64 caracteres
 * hexadecimales. Con MD5 el digest mide 32 y la comparación falla siempre, lo
 * que rechaza TODAS las confirmaciones legítimas y deja los pedidos en PENDING.
 */
export function verifyEpaycoSignature(payload: EpaycoWebhookPayload): boolean {
  const customerId = process.env.EPAYCO_CUSTOMER_ID
  const privateKey = process.env.EPAYCO_PRIVATE_KEY
  if (!customerId || !privateKey || !payload.x_signature) return false

  const expected = crypto
    .createHash("sha256")
    .update(
      `${customerId}^${privateKey}^${payload.x_ref_payco}^${payload.x_transaction_id}^${payload.x_amount}^${payload.x_currency_code}`
    )
    .digest("hex")

  // Comparación en tiempo constante para no filtrar la firma por timing.
  const expectedBuf = Buffer.from(expected, "utf8")
  const receivedBuf = Buffer.from(payload.x_signature, "utf8")
  if (expectedBuf.length !== receivedBuf.length) return false
  return crypto.timingSafeEqual(expectedBuf, receivedBuf)
}

export const EpaycoStatus = {
  ACCEPTED: "1",
  REJECTED: "2",
  PENDING: "3",
  FAILED: "4",
  EXPIRED: "9",
  ABANDONED: "10",
  CANCELLED: "11",
} as const

/** Endpoint público de ePayco para consultar una transacción por `ref_payco`. */
const EPAYCO_VALIDATION_URL = "https://secure.epayco.co/validation/v1/reference/"
const EPAYCO_VALIDATION_TIMEOUT_MS = 10_000
const REF_PAYCO_PATTERN = /^[A-Za-z0-9_-]{6,64}$/

/** Transacción tal como la devuelve la consulta por referencia, ya normalizada. */
export interface EpaycoTransaction {
  refPayco: string
  transactionId: string
  invoice: string
  amount: string
  currencyCode: string
  codResponse: string
  transactionState: string
  testRequest: string
  /** Motivo en palabras de ePayco (`x_response_reason_text`); vacío si no lo manda. */
  responseReason: string
}

interface EpaycoValidationResponse {
  success?: boolean
  data?: Record<string, unknown>
}

function asString(value: unknown): string {
  if (value === null || value === undefined) return ""
  return String(value)
}

/**
 * Consulta a ePayco el resultado de una transacción a partir del `ref_payco`
 * con el que la pasarela redirige a la página de respuesta.
 *
 * La respuesta viene del servidor de ePayco (no del navegador del cliente),
 * así que es una fuente confiable para confirmar un pago cuando el webhook
 * todavía no llegó. Devuelve `null` si la referencia no existe o el servicio
 * no responde; nunca lanza.
 */
export async function fetchEpaycoTransaction(refPayco: string): Promise<EpaycoTransaction | null> {
  if (!REF_PAYCO_PATTERN.test(refPayco)) return null

  try {
    const response = await fetch(`${EPAYCO_VALIDATION_URL}${encodeURIComponent(refPayco)}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(EPAYCO_VALIDATION_TIMEOUT_MS),
      cache: "no-store",
    })
    if (!response.ok) {
      console.error(`[epayco] Consulta de referencia ${refPayco} respondió ${response.status}`)
      return null
    }
    const body = (await response.json()) as EpaycoValidationResponse
    if (!body.success || !body.data) return null

    const data = body.data
    return {
      refPayco: asString(data.x_ref_payco) || refPayco,
      transactionId: asString(data.x_transaction_id),
      invoice: asString(data.x_id_invoice) || asString(data.x_id_factura),
      amount: asString(data.x_amount),
      currencyCode: asString(data.x_currency_code),
      codResponse: asString(data.x_cod_response),
      transactionState: asString(data.x_transaction_state),
      testRequest: asString(data.x_test_request),
      responseReason: asString(data.x_response_reason_text),
    }
  } catch (error) {
    console.error(`[epayco] No se pudo consultar la referencia ${refPayco}:`, error)
    return null
  }
}
