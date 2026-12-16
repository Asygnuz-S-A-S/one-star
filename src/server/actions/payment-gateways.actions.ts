"use server"

import { revalidatePath } from "next/cache"
import { requireSuperAdmin, UnauthorizedError } from "@/server/auth/require-admin"
import {
  getCheckoutPaymentOptions,
  PaymentGatewaysError,
  updatePaymentGatewaySwitches,
  type PaymentGatewaySwitches,
} from "@/server/services/payment-gateways.service"
import { PaymentGatewaySwitchesInputSchema } from "@/server/validators/payment-gateways.validator"

/** Pasarelas que el checkout puede ofrecer ahora (encendidas y con credenciales). */
export async function getCheckoutPaymentOptionsAction(): Promise<PaymentGatewaySwitches> {
  return getCheckoutPaymentOptions()
}

export interface PaymentGatewaysActionResult {
  success: boolean
  error?: string
}

export async function updatePaymentGatewaysAction(formData: FormData): Promise<PaymentGatewaysActionResult> {
  try {
    await requireSuperAdmin()
    const input = PaymentGatewaySwitchesInputSchema.parse({
      epayco: formData.get("epayco") === "on",
      mercadopago: formData.get("mercadopago") === "on",
      addi: formData.get("addi") === "on",
    })
    await updatePaymentGatewaySwitches(input)
    revalidatePath("/admin/configuracion")
    // Las fichas de producto muestran el widget de Addi y el texto de pago.
    revalidatePath("/", "layout")
    return { success: true }
  } catch (error: unknown) {
    if (error instanceof UnauthorizedError || error instanceof PaymentGatewaysError) {
      return { success: false, error: error.message }
    }
    console.error("[payment-gateways] updatePaymentGatewaysAction:", error)
    return { success: false, error: "No se pudieron guardar las pasarelas" }
  }
}
