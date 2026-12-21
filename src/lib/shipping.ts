/**
 * Constantes y lógica de envío compartidas entre cliente y servidor.
 * IMPORTANTE: el servidor SIEMPRE recalcula el costo de envío con esta
 * lógica; los valores enviados por el cliente son solo informativos.
 */

/** "pickup": el cliente paga en línea y recoge en una tienda física, sin costo de envío. */
export type ShippingMethod = "standard" | "express" | "pickup"

export interface ShippingRates {
  /** Compra desde la que el envío estándar es gratis, en pesos. */
  freeThreshold: number
  standardCost: number
  expressCost: number
}

/** Valores de respaldo. La tienda publicada usa los de Configuración. */
export const DEFAULT_SHIPPING_RATES: ShippingRates = {
  freeThreshold: 299_900,
  standardCost: 14_900,
  expressCost: 25_000,
}

export const STANDARD_SHIPPING_THRESHOLD = DEFAULT_SHIPPING_RATES.freeThreshold
export const STANDARD_SHIPPING_COST = DEFAULT_SHIPPING_RATES.standardCost
export const EXPRESS_SHIPPING_COST = DEFAULT_SHIPPING_RATES.expressCost

/** Envíos a domicilio que se pueden encender o apagar en Admin → Configuración → Envíos. */
export type HomeDeliveryMethod = "standard" | "express"

export interface ShippingMethodSwitches {
  standard: boolean
  express: boolean
}

/** Sin Configuración (o si falla la lectura) se ofrecen los dos, como siempre. */
export const DEFAULT_SHIPPING_METHOD_SWITCHES: ShippingMethodSwitches = { standard: true, express: true }

/**
 * Los dos apagados no es un estado válido (el admin no deja guardarlo); si la base
 * quedara así por una edición directa, se ofrecen los dos para no bloquear el checkout.
 */
export function normalizeShippingMethodSwitches(switches: ShippingMethodSwitches): ShippingMethodSwitches {
  return switches.standard || switches.express ? switches : DEFAULT_SHIPPING_METHOD_SWITCHES
}

/** Envío a domicilio que la tienda cotiza antes del checkout: el estándar, o el express si el estándar está apagado. */
export function getQuotedHomeDelivery(switches: ShippingMethodSwitches): HomeDeliveryMethod {
  return !switches.standard && switches.express ? "express" : "standard"
}

/** Umbral de envío gratis que se puede anunciar. El envío gratis es del estándar: apagado, no se anuncia. */
export function getAdvertisedFreeThreshold(rates: ShippingRates, switches: ShippingMethodSwitches): number | null {
  return getQuotedHomeDelivery(switches) === "standard" ? rates.freeThreshold : null
}

/**
 * Método con el que el checkout puede seguir: el elegido si está encendido, y si
 * no, el primer envío a domicilio encendido. "Recoger en tienda" no depende de estos
 * interruptores. Si los dos estuvieran apagados (el servicio no lo permite) se deja el elegido.
 */
export function resolveShippingMethod(
  method: ShippingMethod,
  switches: ShippingMethodSwitches
): ShippingMethod {
  if (method === "pickup" || switches[method]) return method
  if (switches.standard) return "standard"
  if (switches.express) return "express"
  return method
}

export interface ShippingCostOptions {
  /** Pedido compuesto solo por productos digitales (tarjetas de regalo): sin envío. */
  digitalOnly?: boolean
  /** Tarifas vigentes. Si no llegan, se usan los valores de respaldo. */
  rates?: ShippingRates
}

export function getShippingCost(
  method: ShippingMethod,
  subtotal: number,
  options: ShippingCostOptions = {}
): number {
  const rates = options.rates ?? DEFAULT_SHIPPING_RATES
  if (options.digitalOnly || method === "pickup") return 0
  if (method === "express") return rates.expressCost
  return subtotal >= rates.freeThreshold ? 0 : rates.standardCost
}
