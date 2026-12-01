import "server-only"

import { createHash } from "node:crypto"
import {
  getMetaConversionsCredentials,
  getMetaMessagingCredentials,
} from "@/server/services/store-settings.service"
import {
  claimMetaMessagingEvent,
  findOrderAttribution,
} from "@/server/repositories/order.repository"
import type { OrderDTO } from "@/server/services/order.service"

/**
 * API de Conversiones de Meta (server-side). Complementa al píxel del
 * navegador: el `Purchase` se envía desde el webhook de pago, que es la única
 * fuente confiable de que el pedido se pagó. Ambos eventos comparten
 * `event_id` = id del pedido para que Meta los deduplique.
 *
 * Hay DOS canales y un pedido va por uno solo:
 *
 * 1. Web (`action_source: "website"`, endpoint `/{pixelId}/events`). Para que
 *    Meta pueda atribuir la venta al anuncio necesita los identificadores del
 *    clic: `fbc` (que nace del `fbclid` de la URL), `fbp` y el user-agent. El
 *    webhook corre sin navegador, así que no puede leer esas cookies: se
 *    guardan en el pedido al hacer el checkout. Sin ellos Meta recibe la
 *    compra pero no sabe de qué campaña vino, y el ROAS queda en blanco.
 *
 * 2. Mensajería (`action_source: "business_messaging"`, endpoint
 *    `/{datasetId}/events`). Para las ventas que nacen en un anuncio de
 *    Click-to-WhatsApp. La llave es el `ctwa_clid` que el bot guardó en el
 *    lead al llegar el primer mensaje. Otro endpoint, otro token y otros
 *    permisos (`whatsapp_business_manage_events`), y Meta NO deduplica: la
 *    guarda es nuestra (ver `claimMetaMessagingEvent`).
 */

const GRAPH_API_VERSION = "v21.0"
const GRAPH_API_BASE = "https://graph.facebook.com"
const REQUEST_TIMEOUT_MS = 8_000
const CURRENCY = "COP"
const COLOMBIA_COUNTRY_CODE = "57"
const COLOMBIA_MOBILE_LENGTH = 10

export interface MetaPurchaseInput {
  orderId: string
  total: number
  email: string | null
  fullName: string | null
  phone: string | null
  userId: string | null
  items: Array<{ productId: string; quantity: number; unitPrice: number }>
  /** Fecha de pago; por defecto ahora. */
  eventTime?: Date
  /** Identificador del clic de Meta, derivado del `fbclid`. Va sin hashear. */
  fbc?: string | null
  /** Cookie del navegador que agrupa las visitas de la persona. Sin hashear. */
  fbp?: string | null
  /** User-agent de quien compró; Meta lo exige para los eventos de la web. */
  userAgent?: string | null
  /** Click-id de Click-to-WhatsApp. Si existe, la venta va por mensajería. */
  ctwaClid?: string | null
}

export interface MetaConversionsPayload {
  data: Array<{
    event_name: "Purchase"
    event_time: number
    event_id: string
    action_source: "website"
    event_source_url?: string
    user_data: Record<string, string[] | string>
    custom_data: {
      currency: string
      value: number
      content_type: "product"
      content_ids: string[]
      contents: Array<{ id: string; quantity: number; item_price: number }>
      num_items: number
      order_id: string
    }
  }>
  test_event_code?: string
}

export type MetaSendResult =
  | { sent: true }
  | {
      sent: false
      reason: "not-configured" | "request-failed" | "http-error" | "already-sent"
      detail?: string
    }

/** Meta exige SHA-256 sobre el valor normalizado (minúsculas, sin espacios). */
export function hashForMeta(value: string): string {
  return createHash("sha256").update(value.trim().toLowerCase()).digest("hex")
}

/** Solo dígitos con indicativo. Un celular colombiano de 10 dígitos recibe el 57. */
export function normalizePhoneForMeta(phone: string): string | null {
  const digits = phone.replace(/\D/g, "")
  if (digits.length < 7) return null
  if (digits.length === COLOMBIA_MOBILE_LENGTH && digits.startsWith("3")) {
    return `${COLOMBIA_COUNTRY_CODE}${digits}`
  }
  return digits
}

function splitName(fullName: string): { first: string | null; last: string | null } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return { first: null, last: null }
  return { first: parts[0], last: parts.length > 1 ? parts.slice(1).join(" ") : null }
}

function buildUserData(input: MetaPurchaseInput): Record<string, string[] | string> {
  const userData: Record<string, string[] | string> = {}
  if (input.email) userData.em = [hashForMeta(input.email)]
  const phone = input.phone ? normalizePhoneForMeta(input.phone) : null
  if (phone) userData.ph = [hashForMeta(phone)]
  if (input.fullName) {
    const { first, last } = splitName(input.fullName)
    if (first) userData.fn = [hashForMeta(first)]
    if (last) userData.ln = [hashForMeta(last)]
  }
  if (input.userId) userData.external_id = [hashForMeta(input.userId)]
  userData.country = [hashForMeta("co")]
  // Estos tres NO se hashean: son identificadores técnicos del clic, no datos
  // personales, y Meta los necesita tal cual para amarrar la venta al anuncio.
  if (input.fbc) userData.fbc = input.fbc
  if (input.fbp) userData.fbp = input.fbp
  if (input.userAgent) userData.client_user_agent = input.userAgent
  return userData
}

export function buildPurchasePayload(
  input: MetaPurchaseInput,
  options: { testEventCode?: string | null; sourceUrl?: string | null } = {},
): MetaConversionsPayload {
  const contents = input.items.map((item) => ({
    id: item.productId,
    quantity: item.quantity,
    item_price: item.unitPrice,
  }))
  const eventTime = Math.floor((input.eventTime ?? new Date()).getTime() / 1000)

  const payload: MetaConversionsPayload = {
    data: [
      {
        event_name: "Purchase",
        event_time: eventTime,
        event_id: input.orderId,
        action_source: "website",
        ...(options.sourceUrl ? { event_source_url: options.sourceUrl } : {}),
        user_data: buildUserData(input),
        custom_data: {
          currency: CURRENCY,
          value: input.total,
          content_type: "product",
          content_ids: contents.map((content) => content.id),
          contents,
          num_items: contents.reduce((sum, content) => sum + content.quantity, 0),
          order_id: input.orderId,
        },
      },
    ],
  }
  if (options.testEventCode) payload.test_event_code = options.testEventCode
  return payload
}

function readShippingPhone(shippingAddress: unknown): string | null {
  if (!shippingAddress || typeof shippingAddress !== "object") return null
  const phone = (shippingAddress as { phone?: unknown }).phone
  return typeof phone === "string" && phone.length > 0 ? phone : null
}

export function purchaseInputFromOrder(order: OrderDTO): MetaPurchaseInput {
  return {
    orderId: order.id,
    total: order.total,
    email: order.customerEmail ?? order.userEmail,
    fullName: order.customerName,
    phone: readShippingPhone(order.shippingAddress),
    userId: order.userId,
    items: (order.items ?? []).map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
    })),
  }
}

function successPageUrl(): string | null {
  const base = process.env.BETTER_AUTH_URL
  return base ? `${base.replace(/\/$/, "")}/checkout/success` : null
}

export async function sendMetaPurchaseEvent(input: MetaPurchaseInput): Promise<MetaSendResult> {
  const credentials = await getMetaConversionsCredentials()
  if (!credentials) return { sent: false, reason: "not-configured" }

  const payload = buildPurchasePayload(input, {
    testEventCode: credentials.testEventCode,
    sourceUrl: successPageUrl(),
  })
  const url = `${GRAPH_API_BASE}/${GRAPH_API_VERSION}/${credentials.pixelId}/events`

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, access_token: credentials.accessToken }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => "")
      console.error(
        `[meta-capi] Purchase ${input.orderId} rechazado (HTTP ${response.status}): ${detail}`,
      )
      return { sent: false, reason: "http-error", detail }
    }
    return { sent: true }
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error)
    console.error(`[meta-capi] Purchase ${input.orderId} no enviado: ${detail}`)
    return { sent: false, reason: "request-failed", detail }
  }
}

/**
 * Evento de compra para el canal de mensajería. La forma la fija Meta: el
 * `ctwa_clid` y el id de la cuenta de WhatsApp Business van dentro de
 * `user_data` y sin hashear, y no lleva `event_source_url` porque la venta no
 * nace en una página.
 */
export function buildMessagingPurchasePayload(
  input: MetaPurchaseInput,
  options: { whatsappBusinessId: string; ctwaClid: string },
): MetaMessagingPayload {
  const eventTime = Math.floor((input.eventTime ?? new Date()).getTime() / 1000)
  return {
    data: [
      {
        event_name: "Purchase",
        event_time: eventTime,
        action_source: "business_messaging",
        messaging_channel: "whatsapp",
        user_data: {
          whatsapp_business_account_id: options.whatsappBusinessId,
          ctwa_clid: options.ctwaClid,
        },
        custom_data: {
          currency: CURRENCY,
          value: input.total,
          order_id: input.orderId,
        },
      },
    ],
  }
}

export interface MetaMessagingPayload {
  data: Array<{
    event_name: "Purchase"
    event_time: number
    action_source: "business_messaging"
    messaging_channel: "whatsapp"
    user_data: { whatsapp_business_account_id: string; ctwa_clid: string }
    custom_data: { currency: string; value: number; order_id: string }
  }>
}

/**
 * Avisa de la venta por el canal de mensajería. Solo se llama cuando ya se
 * ganó la guarda de deduplicación: si falla, NO se libera la guarda a
 * propósito. Un evento perdido se puede reenviar a mano mirando el log; un
 * evento duplicado infla los ingresos de la campaña y empuja a subirle
 * presupuesto a una pauta que no está vendiendo, y eso no se nota.
 */
export async function sendMetaMessagingPurchaseEvent(
  input: MetaPurchaseInput & { ctwaClid: string },
): Promise<MetaSendResult> {
  const credentials = await getMetaMessagingCredentials()
  if (!credentials) return { sent: false, reason: "not-configured" }

  const payload = buildMessagingPurchasePayload(input, {
    whatsappBusinessId: credentials.whatsappBusinessId,
    ctwaClid: input.ctwaClid,
  })
  const url = `${GRAPH_API_BASE}/${GRAPH_API_VERSION}/${credentials.datasetId}/events`

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, access_token: credentials.accessToken }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => "")
      console.error(
        `[meta-capi-wa] Purchase ${input.orderId} rechazado (HTTP ${response.status}): ${detail}`,
      )
      return { sent: false, reason: "http-error", detail }
    }
    return { sent: true }
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error)
    console.error(`[meta-capi-wa] Purchase ${input.orderId} no enviado: ${detail}`)
    return { sent: false, reason: "request-failed", detail }
  }
}

/**
 * Atajo para el webhook: elige el canal y envía. Un pedido va por UNO solo —
 * mandarlo por los dos lo contaría dos veces, porque la deduplicación por
 * `event_id` solo existe en el canal de la web.
 *
 * Si el pedido nació de una conversación que vino de un anuncio de
 * Click-to-WhatsApp (el lead tiene `ctwa_clid`), manda por mensajería. Si no,
 * por la web, con los identificadores del clic que el checkout guardó.
 */
export async function sendMetaPurchaseForOrder(order: OrderDTO): Promise<MetaSendResult> {
  const attribution = await findOrderAttribution(order.id).catch((error: unknown) => {
    console.error(`[meta-capi] No se pudo leer la atribución del pedido ${order.id}:`, error)
    return null
  })

  const base = purchaseInputFromOrder(order)
  const ctwaClid = attribution?.lead?.ctwaClid ?? null

  if (ctwaClid) {
    const claimed = await claimMetaMessagingEvent(order.id)
    if (!claimed) {
      // Otra notificación de la pasarela ya lo mandó. Silencio a propósito.
      return { sent: false, reason: "already-sent" }
    }
    return sendMetaMessagingPurchaseEvent({ ...base, ctwaClid })
  }

  return sendMetaPurchaseEvent({
    ...base,
    fbc: attribution?.metaFbc ?? null,
    fbp: attribution?.metaFbp ?? null,
    userAgent: attribution?.metaUserAgent ?? null,
  })
}
