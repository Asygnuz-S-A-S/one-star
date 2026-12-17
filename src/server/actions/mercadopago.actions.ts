"use server"

import { headers } from "next/headers"
import { auth } from "@/lib/auth"
import { getSiteUrl } from "@/lib/site-url"
import {
  buildMercadoPagoOrder,
  createMercadoPagoOrder,
  getMercadoPagoConfig,
  isMercadoPagoAvailable,
} from "@/server/services/mercadopago-payment.service"
import { verifyGuestOrderSuccessToken } from "@/server/services/guest-order.service"
import { getOrderById } from "@/server/services/order.service"
import { extendStockReservation, updateOrderPaymentMethod } from "@/server/repositories/order.repository"
import { startMercadoPagoPaymentSchema } from "@/server/validators/mercadopago.validator"
import { isPaymentGatewayEnabled } from "@/server/services/payment-gateways.service"

/** El checkout solo muestra Mercado Pago si el servidor tiene credenciales y está encendido en el admin. */
export async function getMercadoPagoAvailabilityAction(): Promise<boolean> {
  if (!isMercadoPagoAvailable()) return false
  return isPaymentGatewayEnabled("mercadopago").catch(() => false)
}

export type StartMercadoPagoPaymentResult =
  | { success: true; redirectUrl: string }
  | { success: false; error: string }

const GENERIC_ERROR = "No pudimos conectar con Mercado Pago. Intenta de nuevo o usa otro medio de pago."

/**
 * Inicia el pago con Mercado Pago de un pedido ya creado. Solo lo puede hacer
 * la cuenta dueña del pedido o el invitado con su token firmado; los montos y
 * datos salen del pedido guardado, no del navegador.
 */
export async function startMercadoPagoPaymentAction(input: {
  orderId: string
  guestToken?: string
}): Promise<StartMercadoPagoPaymentResult> {
  const parsed = startMercadoPagoPaymentSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: GENERIC_ERROR }
  const { orderId, guestToken } = parsed.data

  const config = getMercadoPagoConfig()
  if (!config) return { success: false, error: GENERIC_ERROR }
  if (!(await isPaymentGatewayEnabled("mercadopago").catch(() => false))) {
    return { success: false, error: "Mercado Pago no está disponible en este momento. Usa otro medio de pago." }
  }

  const order = await getOrderById(orderId)
  if (!order) return { success: false, error: GENERIC_ERROR }

  const guest = verifyGuestOrderSuccessToken(guestToken)
  const isGuestOwner = guest?.orderId === order.id && order.userId === null
  let isAccountOwner = false
  if (!isGuestOwner && order.userId) {
    const session = await auth.api.getSession({ headers: await headers() })
    isAccountOwner = session?.user?.id === order.userId
  }
  if (!isGuestOwner && !isAccountOwner) return { success: false, error: GENERIC_ERROR }

  if (order.status !== "PENDING" || order.paymentStatus !== "PENDING") {
    return { success: false, error: "Este pedido ya no está pendiente de pago." }
  }
  if (!order.customerEmail) return { success: false, error: GENERIC_ERROR }

  const result = await createMercadoPagoOrder(
    buildMercadoPagoOrder(order, getSiteUrl(), isGuestOwner ? guestToken : undefined, config.maxInstallments)
  )
  if (!result.ok) return { success: false, error: GENERIC_ERROR }

  await updateOrderPaymentMethod(order.id, "mercadopago")
  await extendStockReservation(order.id)
  return { success: true, redirectUrl: result.checkoutUrl }
}
