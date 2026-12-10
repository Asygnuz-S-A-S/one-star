/**
 * Eventos de comercio electrónico de GA4 hacia el `dataLayer` de Google Tag Manager.
 *
 * Se disparan en los mismos puntos que el píxel de Meta (`trackMetaEvent` llama aquí),
 * así ambos ven el mismo embudo sin duplicar llamadas en los componentes:
 *   ViewContent → view_item · AddToCart → add_to_cart · InitiateCheckout → begin_checkout · Purchase → purchase
 *
 * En GTM, la etiqueta de GA4 y la conversión "Compra" de Google Ads leen `ecommerce.*`.
 * `purchase` lleva `transaction_id` = id del pedido para que Google no cuente dos veces
 * la misma compra si la página de éxito se recarga.
 *
 * Sin consentimiento de cookies no se escribe nada: GTM tampoco carga en ese caso.
 */

import { getCookieConsent } from "@/lib/cookies/consent"
import type { MetaEventOptions, MetaEventParams, MetaStandardEvent } from "./meta-pixel"

export type GoogleEcommerceEvent = "view_item" | "add_to_cart" | "begin_checkout" | "purchase"

const GA4_EVENT_BY_META: Partial<Record<MetaStandardEvent, GoogleEcommerceEvent>> = {
  ViewContent: "view_item",
  AddToCart: "add_to_cart",
  InitiateCheckout: "begin_checkout",
  Purchase: "purchase",
}

export interface GoogleEcommerceItem {
  item_id: string
  item_name?: string
  item_category?: string
  price?: number
  quantity: number
}

export interface GoogleEcommercePayload {
  event: GoogleEcommerceEvent
  ecommerce: {
    currency: string
    value: number
    transaction_id?: string
    items: GoogleEcommerceItem[]
  }
}

/** Traduce los parámetros del evento de Meta al formato de comercio electrónico de GA4. */
export function buildGoogleEcommercePayload(
  event: MetaStandardEvent,
  params: MetaEventParams,
  options: MetaEventOptions = {},
): GoogleEcommercePayload | null {
  const googleEvent = GA4_EVENT_BY_META[event]
  if (!googleEvent) return null

  const contents =
    params.contents && params.contents.length > 0
      ? params.contents
      : (params.content_ids ?? []).map((id) => ({ id, quantity: 1, item_price: undefined }))
  // El nombre y la categoría solo se conocen con certeza cuando el evento es de un producto.
  const singleProduct = contents.length === 1

  const items: GoogleEcommerceItem[] = contents.map((content) => ({
    item_id: content.id,
    ...(singleProduct && params.content_name ? { item_name: params.content_name } : {}),
    ...(singleProduct && params.content_category ? { item_category: params.content_category } : {}),
    ...(typeof content.item_price === "number" ? { price: content.item_price } : {}),
    quantity: content.quantity,
  }))

  return {
    event: googleEvent,
    ecommerce: {
      currency: params.currency ?? "COP",
      value: typeof params.value === "number" ? params.value : 0,
      ...(googleEvent === "purchase" && options.eventId ? { transaction_id: options.eventId } : {}),
      items,
    },
  }
}

/**
 * Escribe el evento en `window.dataLayer`. Devuelve `true` si se escribió.
 * Antes de cada evento se limpia `ecommerce` (recomendación de Google) para que
 * un evento no herede los productos del anterior.
 */
export function pushGoogleEcommerceEvent(
  event: MetaStandardEvent,
  params: MetaEventParams = {},
  options: MetaEventOptions = {},
): boolean {
  if (typeof window === "undefined") return false
  if (getCookieConsent() !== "accepted") return false
  const payload = buildGoogleEcommercePayload(event, params, options)
  if (!payload) return false

  window.dataLayer = window.dataLayer || []
  window.dataLayer.push({ ecommerce: null })
  window.dataLayer.push(payload)
  return true
}
