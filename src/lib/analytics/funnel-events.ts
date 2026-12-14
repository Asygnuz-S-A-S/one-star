/**
 * Eventos explícitos del embudo de la analítica propia.
 *
 * Las vistas se clasifican por ruta (`web-events.ts`), pero agregar a la bolsa,
 * abrir la pasarela o un error de pago no cambian la URL: esos los manda el
 * navegador con un nombre de evento. Este módulo es código puro (sin red ni
 * base) para que lo compartan el cliente, el validador y el panel.
 *
 * Privacidad: ningún evento lleva datos personales. Solo slug, talla, color,
 * precio, cantidad, el id del pedido, el motivo de un error o el estado del pago.
 */

import type { WebEventKind } from "./web-events"

export const FUNNEL_EVENTS = [
  "add_to_cart",
  "remove_from_cart",
  "begin_checkout",
  "order_created",
  "payment_opened",
  "payment_error",
  "payment_returned",
] as const

export type FunnelEventName = (typeof FUNNEL_EVENTS)[number]

/** Tipo de `WebEvent` en que se guarda cada evento explícito. */
export const FUNNEL_EVENT_TYPE: Record<FunnelEventName, WebEventKind> = {
  add_to_cart: "ADD_TO_CART",
  remove_from_cart: "REMOVE_FROM_CART",
  begin_checkout: "BEGIN_CHECKOUT",
  order_created: "ORDER_CREATED",
  payment_opened: "PAYMENT_OPENED",
  payment_error: "PAYMENT_ERROR",
  payment_returned: "PAYMENT_RETURNED",
}

/** Desde dónde se agregó a la bolsa. */
export const CART_SOURCES = [
  "ficha",
  "comprar_ahora",
  "compra_rapida",
  "chat",
  "tarjeta_regalo",
  "enlace_whatsapp",
  "bolsa",
  "checkout",
] as const
export type CartSource = (typeof CART_SOURCES)[number]

export const PAYMENT_PROVIDERS = ["epayco", "addi", "mercadopago"] as const
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number]

/** Motivos de error de pago. Lista cerrada: el panel los cuenta por motivo. */
export const PAYMENT_ERROR_REASONS = [
  "script_load_failed",
  "script_unavailable",
  "missing_public_key",
  "open_failed",
  "addi_start_failed",
  "mercadopago_start_failed",
] as const
export type PaymentErrorReason = (typeof PAYMENT_ERROR_REASONS)[number]

export const PAYMENT_ERROR_LABELS: Record<PaymentErrorReason, string> = {
  script_load_failed: "No cargó el script de ePayco",
  script_unavailable: "ePayco no estaba listo al pagar",
  missing_public_key: "Falta la llave pública de ePayco",
  open_failed: "Falló al abrir la pasarela",
  addi_start_failed: "Addi no aceptó la solicitud",
  mercadopago_start_failed: "Mercado Pago no creó el cobro",
}

/** Estado con que vuelve a la página de respuesta (lo confirma el servidor en esa página). */
export const PAYMENT_RETURN_STATUSES = ["approved", "pending", "rejected", "unknown"] as const
export type PaymentReturnStatus = (typeof PAYMENT_RETURN_STATUSES)[number]

export const PAYMENT_RETURN_LABELS: Record<PaymentReturnStatus, string> = {
  approved: "Aprobado",
  pending: "Pendiente",
  rejected: "Rechazado",
  unknown: "Sin confirmar",
}

/** Una línea de la bolsa, tal como se mide. */
export interface CartLineEventData {
  productSlug: string
  productId?: string
  size?: string
  color?: string
  /** Precio unitario cobrado (con descuento si lo hay). */
  price?: number
  quantity: number
  source?: CartSource
}

export interface FunnelEventDataMap {
  add_to_cart: CartLineEventData
  remove_from_cart: CartLineEventData
  begin_checkout: { items: number; value: number }
  order_created: { orderId: string; total: number }
  payment_opened: { orderId: string; provider: PaymentProvider }
  payment_error: {
    orderId?: string
    provider: PaymentProvider
    reason: PaymentErrorReason
    /** Mensaje técnico corto, sin datos personales. */
    detail?: string
  }
  payment_returned: { orderId?: string; status: PaymentReturnStatus }
}

export type FunnelEventPayload = {
  [E in FunnelEventName]: { event: E; data: FunnelEventDataMap[E] }
}[FunnelEventName]

/** Línea de la bolsa a partir de un ítem del carrito. */
export function cartLineEventData(
  item: {
    slug: string
    productId?: string
    size?: string
    color?: string
    price?: number
  },
  quantity: number,
  source?: CartSource,
): CartLineEventData {
  return {
    productSlug: item.slug,
    ...(item.productId ? { productId: item.productId } : {}),
    ...(item.size ? { size: item.size } : {}),
    ...(item.color ? { color: item.color } : {}),
    ...(typeof item.price === "number" && Number.isFinite(item.price) ? { price: item.price } : {}),
    quantity: Math.max(1, Math.round(quantity)),
    ...(source ? { source } : {}),
  }
}

const MAX_DETAIL_LENGTH = 120

/**
 * Deja un mensaje de error apto para guardar: corto, sin correos ni números
 * largos (documento, teléfono, tarjeta) por si el mensaje los arrastra.
 */
export function scrubErrorDetail(raw: unknown): string | undefined {
  let text: string
  if (raw instanceof Error) text = `${raw.name}: ${raw.message}`
  else if (typeof raw === "string") text = raw
  else return undefined
  const clean = text
    .replace(/[^\s@]+@[^\s@]+/g, "[correo]")
    .replace(/\d[\d\s-]{5,}\d/g, "[número]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_DETAIL_LENGTH)
  return clean.length > 0 ? clean : undefined
}
