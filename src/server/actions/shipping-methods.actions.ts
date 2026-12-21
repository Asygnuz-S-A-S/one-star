"use server"

import { revalidatePath } from "next/cache"
import { requireSuperAdmin, UnauthorizedError } from "@/server/auth/require-admin"
import {
  getShippingMethodSwitchesOrDefault,
  ShippingMethodsError,
  updateShippingMethodSwitches,
} from "@/server/services/shipping-methods.service"
import type { ShippingMethodSwitches } from "@/lib/shipping"
import { ShippingMethodSwitchesInputSchema } from "@/server/validators/shipping-methods.validator"

/**
 * Envíos encendidos ahora. El checkout los vuelve a pedir al abrirse y si un pedido se
 * rechaza por envío apagado: el layout de una pestaña ya abierta no se entera del cambio.
 */
export async function getCheckoutShippingMethodsAction(): Promise<ShippingMethodSwitches> {
  return getShippingMethodSwitchesOrDefault()
}

export interface ShippingMethodsActionResult {
  success: boolean
  error?: string
}

export async function updateShippingMethodsAction(formData: FormData): Promise<ShippingMethodsActionResult> {
  try {
    await requireSuperAdmin()
    const input = ShippingMethodSwitchesInputSchema.parse({
      standard: formData.get("standard") === "on",
      express: formData.get("express") === "on",
    })
    await updateShippingMethodSwitches(input)
    revalidatePath("/admin/configuracion")
    // El checkout lee los interruptores desde el layout de la tienda.
    revalidatePath("/", "layout")
    return { success: true }
  } catch (error: unknown) {
    if (error instanceof UnauthorizedError || error instanceof ShippingMethodsError) {
      return { success: false, error: error.message }
    }
    console.error("[shipping-methods] updateShippingMethodsAction:", error)
    return { success: false, error: "No se pudieron guardar los envíos" }
  }
}
