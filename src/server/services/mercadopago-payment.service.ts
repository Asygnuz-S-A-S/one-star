import "server-only"
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto"
import { EpaycoStatus } from "./epayco.service"
import type { OrderDTO } from "./order.service"
import type { PaymentNotification } from "./payment.service"

/**
 * Pago con Mercado Pago: Checkout Pro sobre la API de Orders.
 * - Crear: POST https://api.mercadopago.com/v1/orders → `checkout_url` (redirección).
 * - Consultar: GET https://api.mercadopago.com/v1/orders/{id}.
 * - Notificación: webhook del panel (evento "Order"), firmado con `x-signature`.
 * La API de Preferencias quedó como legado; por eso se usa Orders.
 */

const API_URL = "https://api.mercadopago.com"
const TIMEOUT_MS = 10_000
/** Ids de Mercado Pago (p. ej. "ORD01J...") y nuestros cuid. */
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

export interface MercadoPagoConfig {
  accessToken: string
  /** Firma secreta del webhook; sin ella el webhook falla cerrado. */
  webhookSecret: string | null
  /** Máximo de cuotas con tarjeta (1 a 36). */
  maxInstallments: number | null
}

/** Fail-closed: sin Access Token no se habla con Mercado Pago ni se ofrece el botón. */
export function getMercadoPagoConfig(): MercadoPagoConfig | null {
  const accessToken = process.env.MERCADOPAGO_ACCESS_TOKEN?.trim()
  if (!accessToken) return null
  const webhookSecret = process.env.MERCADOPAGO_WEBHOOK_SECRET?.trim() || null
  const rawInstallments = Number.parseInt(process.env.MERCADOPAGO_MAX_INSTALLMENTS ?? "", 10)
  const maxInstallments =
    Number.isInteger(rawInstallments) && rawInstallments >= 1 && rawInstallments <= 36 ? rawInstallments : null
  return { accessToken, webhookSecret, maxInstallments }
}

export function isMercadoPagoAvailable(): boolean {
  return getMercadoPagoConfig() !== null
}

/** Montos en pesos enteros, como string (la API no acepta decimales al crear). */
function pesos(value: number): string {
  return String(Math.round(value))
}

function splitName(fullName: string): { first_name: string; last_name: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean)
  const first = parts.shift() ?? ""
  return { first_name: first, last_name: parts.join(" ") || first }
}

interface MercadoPagoItem {
  title: string
  quantity: number
  unit_price: string
  external_code?: string
}

export interface MercadoPagoOrderBody {
  type: "online"
  processing_mode: "manual"
  capture_mode: "automatic_async"
  external_reference: string
  total_amount: string
  description: string
  payer: { email: string; first_name?: string; last_name?: string }
  items: MercadoPagoItem[]
  config: {
    online: {
      success_url: string
      failure_url: string
      pending_url: string
      auto_return: "all"
    }
    payment_method?: { max_installments: number }
  }
}

/**
 * Arma la order con los datos guardados del pedido (nunca con los del
 * navegador). La API exige que `total_amount` sea la suma exacta de los
 * ítems: se detallan los productos y el envío; si hay descuento (cupón) y los
 * ítems ya no suman el total, se manda una sola línea con el total del pedido.
 */
export function buildMercadoPagoOrder(
  order: OrderDTO,
  siteUrl: string,
  guestToken: string | undefined,
  maxInstallments: number | null = null
): MercadoPagoOrderBody {
  const total = Math.round(order.total)
  const shortId = order.id.slice(-8).toUpperCase()
  const detailed: MercadoPagoItem[] = (order.items ?? []).map((item) => ({
    title: item.productName.slice(0, 256),
    quantity: Math.max(1, Math.round(item.quantity)),
    unit_price: pesos(item.unitPrice),
    ...(item.sku ? { external_code: item.sku.slice(0, 64) } : {}),
  }))
  const itemsTotal = detailed.reduce((sum, item) => sum + Number(item.unit_price) * item.quantity, 0)
  const shipping = total - itemsTotal
  if (shipping > 0) detailed.push({ title: "Envío", quantity: 1, unit_price: pesos(shipping) })

  const items =
    detailed.length > 0 && shipping >= 0
      ? detailed
      : [{ title: `Pedido One Star #${shortId}`, quantity: 1, unit_price: pesos(total) }]

  const back = (estado: string) => {
    const url = new URL("/checkout/success", siteUrl)
    url.searchParams.set("orderId", order.id)
    if (guestToken) url.searchParams.set("token", guestToken)
    url.searchParams.set("pasarela", "mercadopago")
    url.searchParams.set("estado", estado)
    return url.toString()
  }

  return {
    type: "online",
    processing_mode: "manual",
    capture_mode: "automatic_async",
    external_reference: order.id,
    total_amount: pesos(total),
    description: `Pedido One Star #${shortId}`,
    payer: {
      email: order.customerEmail ?? "",
      ...(order.customerName ? splitName(order.customerName) : {}),
    },
    items,
    config: {
      online: {
        success_url: back("aprobado"),
        failure_url: back("rechazado"),
        pending_url: back("pendiente"),
        auto_return: "all",
      },
      ...(maxInstallments ? { payment_method: { max_installments: maxInstallments } } : {}),
    },
  }
}

export type MercadoPagoCreateResult =
  | { ok: true; checkoutUrl: string; mpOrderId: string }
  | { ok: false; reason: "not_configured" | "rejected_request" | "unavailable" }

/** Solo se redirige a dominios de Mercado Pago. */
export function isMercadoPagoCheckoutUrl(value: unknown): value is string {
  if (typeof value !== "string") return false
  try {
    const url = new URL(value)
    return url.protocol === "https:" && /(^|\.)mercadopago\.com(\.[a-z]{2})?$/.test(url.hostname)
  } catch {
    return false
  }
}

/** Crea la order de Checkout Pro y devuelve la URL de pago. */
export async function createMercadoPagoOrder(body: MercadoPagoOrderBody): Promise<MercadoPagoCreateResult> {
  const config = getMercadoPagoConfig()
  if (!config) return { ok: false, reason: "not_configured" }

  try {
    const response = await fetch(`${API_URL}/v1/orders`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.accessToken}`,
        "X-Idempotency-Key": randomUUID(),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    })
    if (!response.ok) {
      // Solo el código y el código de error de MP: nunca el cuerpo completo (trae datos del cliente).
      const detail = (await response.json().catch(() => null)) as { errors?: { code?: unknown }[] } | null
      const codes = (detail?.errors ?? []).map((e) => String(e?.code ?? "")).filter(Boolean).join(",")
      console.error(`[mercadopago] Order del pedido ${body.external_reference} no creada: HTTP ${response.status} ${codes}`)
      return { ok: false, reason: response.status >= 400 && response.status < 500 ? "rejected_request" : "unavailable" }
    }
    const data = (await response.json()) as { id?: unknown; checkout_url?: unknown }
    if (typeof data.id !== "string" || !isMercadoPagoCheckoutUrl(data.checkout_url)) {
      console.error(`[mercadopago] Respuesta sin checkout_url válido para el pedido ${body.external_reference}`)
      return { ok: false, reason: "unavailable" }
    }
    return { ok: true, checkoutUrl: data.checkout_url, mpOrderId: data.id }
  } catch (error) {
    console.error(`[mercadopago] Error creando la order del pedido ${body.external_reference}:`, error)
    return { ok: false, reason: "unavailable" }
  }
}

/** Lo que se usa de una order consultada a Mercado Pago. */
export interface MercadoPagoOrder {
  id: string
  status: string
  statusDetail: string
  externalReference: string
  totalAmount: string
  totalPaidAmount: string
}

/** Consulta una order por id. Es la fuente de verdad: el webhook y el retorno solo traen el id. */
export async function fetchMercadoPagoOrder(mpOrderId: string): Promise<MercadoPagoOrder | null> {
  const config = getMercadoPagoConfig()
  if (!config || !ID_PATTERN.test(mpOrderId)) return null
  try {
    const response = await fetch(`${API_URL}/v1/orders/${encodeURIComponent(mpOrderId)}`, {
      headers: { Authorization: `Bearer ${config.accessToken}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    })
    if (!response.ok) {
      console.error(`[mercadopago] Consulta de la order ${mpOrderId}: HTTP ${response.status}`)
      return null
    }
    const data = (await response.json()) as Record<string, unknown>
    const text = (key: string) => (data[key] === undefined || data[key] === null ? "" : String(data[key]))
    if (!text("id")) return null
    return {
      id: text("id"),
      status: text("status").toLowerCase(),
      statusDetail: text("status_detail").toLowerCase(),
      externalReference: text("external_reference"),
      totalAmount: text("total_amount"),
      totalPaidAmount: text("total_paid_amount"),
    }
  } catch (error) {
    console.error(`[mercadopago] Error consultando la order ${mpOrderId}:`, error)
    return null
  }
}

/**
 * Traduce el estado de la order al código que entiende applyPaymentNotification.
 * - processed: cobrada → aprobado.
 * - failed: rechazada → cierra el pedido.
 * - canceled / expired: ese intento murió; el pedido sigue abierto para reintentar.
 * - created, action_required, processing: sigue esperando.
 * - refunded / charged_back: un pedido ya pagado no se toca solo; se revisa a mano.
 */
export function mercadoPagoStatusToPaymentCode(status: string): string {
  switch (status) {
    case "processed":
      return EpaycoStatus.ACCEPTED
    case "failed":
      return EpaycoStatus.REJECTED
    case "canceled":
    case "cancelled":
    case "expired":
      return EpaycoStatus.EXPIRED
    default:
      return EpaycoStatus.PENDING
  }
}

/** Notificación normalizada a partir de la order consultada (null si no es de esta tienda). */
export function mercadoPagoOrderToNotification(mpOrder: MercadoPagoOrder): PaymentNotification | null {
  if (!ID_PATTERN.test(mpOrder.externalReference)) return null
  if (mpOrder.status === "refunded" || mpOrder.status === "charged_back") {
    console.error(
      `[mercadopago] Order ${mpOrder.id} del pedido ${mpOrder.externalReference} quedó ${mpOrder.status} — revisar a mano`
    )
  }
  const code = mercadoPagoStatusToPaymentCode(mpOrder.status)
  return {
    orderId: mpOrder.externalReference,
    refPayco: mpOrder.id,
    // Al aprobar se compara lo efectivamente pagado contra el total del pedido.
    amount: code === EpaycoStatus.ACCEPTED ? mpOrder.totalPaidAmount || "0" : mpOrder.totalAmount,
    codResponse: code,
    paymentMethod: "mercadopago",
    // Sin pago, el detalle de Mercado Pago dice por qué (p. ej. cc_rejected_insufficient_amount).
    ...(code !== EpaycoStatus.ACCEPTED && (mpOrder.statusDetail || mpOrder.status)
      ? { reason: mpOrder.statusDetail || mpOrder.status }
      : {}),
  }
}

function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8")
  const right = Buffer.from(b, "utf8")
  return left.length === right.length && timingSafeEqual(left, right)
}

/**
 * Valida `x-signature` ("ts=...,v1=...") del webhook: HMAC-SHA256 en hex, con
 * la firma secreta, sobre el manifest `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`.
 * Según Mercado Pago, un `data.id` alfanumérico va en minúsculas y las partes
 * que no lleguen se omiten del manifest.
 * Devuelve null si la firma secreta no está configurada (el webhook falla cerrado).
 */
export function verifyMercadoPagoSignature(params: {
  xSignature: string | null
  xRequestId: string | null
  dataId: string | null
}): boolean | null {
  const secret = getMercadoPagoConfig()?.webhookSecret
  if (!secret) return null
  if (!params.xSignature) return false

  let ts = ""
  let v1 = ""
  for (const part of params.xSignature.split(",")) {
    const [key, ...rest] = part.split("=")
    const value = rest.join("=").trim()
    if (key?.trim() === "ts") ts = value
    if (key?.trim() === "v1") v1 = value
  }
  if (!ts || !v1) return false

  let manifest = ""
  if (params.dataId) manifest += `id:${params.dataId.toLowerCase()};`
  if (params.xRequestId) manifest += `request-id:${params.xRequestId};`
  manifest += `ts:${ts};`

  const expected = createHmac("sha256", secret).update(manifest).digest("hex")
  return safeEqualHex(expected, v1.toLowerCase())
}

export { ID_PATTERN as MERCADOPAGO_ID_PATTERN }
