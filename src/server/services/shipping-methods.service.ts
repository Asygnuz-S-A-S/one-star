import "server-only"
import {
  getShippingMethodSwitchesRecord,
  updateStoreSettingsRecord,
} from "@/server/repositories/store-settings.repository"
import {
  DEFAULT_SHIPPING_METHOD_SWITCHES,
  normalizeShippingMethodSwitches,
  type HomeDeliveryMethod,
  type ShippingMethod,
  type ShippingMethodSwitches,
} from "@/lib/shipping"
import type { ShippingMethodSwitchesInput } from "@/server/validators/shipping-methods.validator"

/**
 * Interruptores de los envíos a domicilio (Admin → Configuración → Envíos).
 * Apagado = el checkout no lo muestra y `placeOrder` rechaza pedidos nuevos con él.
 * No toca los pedidos que ya existen. "Recoger en tienda" va aparte (Admin → Tiendas).
 */
export const SHIPPING_METHOD_LABELS: Record<HomeDeliveryMethod, string> = {
  standard: "Envío estándar",
  express: "Envío express",
}

/** Convierte las columnas de StoreSettings en interruptores (sin fila, los dos encendidos). */
export function shippingMethodSwitchesFromRecord(
  row: { shippingStandardEnabled?: boolean | null; shippingExpressEnabled?: boolean | null } | null | undefined
): ShippingMethodSwitches {
  return normalizeShippingMethodSwitches({
    standard: row?.shippingStandardEnabled ?? true,
    express: row?.shippingExpressEnabled ?? true,
  })
}

export async function getShippingMethodSwitches(): Promise<ShippingMethodSwitches> {
  return shippingMethodSwitchesFromRecord(await getShippingMethodSwitchesRecord())
}

/** Para la tienda pública: si la lectura falla se ofrecen los dos, como antes de los interruptores. */
export async function getShippingMethodSwitchesOrDefault(): Promise<ShippingMethodSwitches> {
  return getShippingMethodSwitches().catch((error: unknown) => {
    console.error("[shipping-methods] no se pudieron leer los interruptores de envío:", error)
    return DEFAULT_SHIPPING_METHOD_SWITCHES
  })
}

export interface ShippingMethodAdminItem {
  key: HomeDeliveryMethod
  label: string
  enabled: boolean
}

export async function getShippingMethodsForAdmin(): Promise<ShippingMethodAdminItem[]> {
  const switches = await getShippingMethodSwitches()
  return (Object.keys(SHIPPING_METHOD_LABELS) as HomeDeliveryMethod[]).map((key) => ({
    key,
    label: SHIPPING_METHOD_LABELS[key],
    enabled: switches[key],
  }))
}

export class ShippingMethodsError extends Error {}

/** Siempre debe quedar al menos un envío a domicilio encendido; si no, nadie podría recibir su pedido. */
export async function updateShippingMethodSwitches(
  input: ShippingMethodSwitchesInput
): Promise<ShippingMethodSwitches> {
  if (!input.standard && !input.express) {
    throw new ShippingMethodsError(
      "Deja encendido al menos un envío a domicilio (estándar o express); si no, nadie podría recibir su pedido."
    )
  }
  const updated = await updateStoreSettingsRecord({
    shippingStandardEnabled: input.standard,
    shippingExpressEnabled: input.express,
  })
  return { standard: updated.shippingStandardEnabled, express: updated.shippingExpressEnabled }
}

/** El mensaje lo ve el comprador en el checkout. */
export class ShippingMethodUnavailableError extends Error {}

/**
 * Lo llama `placeOrder` antes de crear el pedido. Un pedido solo digital (tarjetas de
 * regalo) no tiene envío, y "recoger en tienda" no depende de estos interruptores.
 */
export async function assertShippingMethodAvailable(
  method: ShippingMethod,
  options: { digitalOnly?: boolean } = {}
): Promise<void> {
  if (options.digitalOnly || method === "pickup") return
  const switches = await getShippingMethodSwitchesOrDefault()
  if (switches[method]) return
  throw new ShippingMethodUnavailableError(
    `El ${SHIPPING_METHOD_LABELS[method].toLowerCase()} no está disponible en este momento. Elige otra forma de envío.`
  )
}
