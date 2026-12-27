"use server"

import "server-only"
import { cookies, headers } from "next/headers"
import { auth } from "@/lib/auth"
import { LEAD_COOKIE_NAME, verifyLeadCookieValue } from "@/lib/lead-cookie"
import { prisma } from "@/server/db/prisma"
import { cancelUnpaidOrder, getOrderById, placeOrder } from "@/server/services/order.service"
import { extendStockReservation } from "@/server/repositories/order.repository"
import { linkOrderToLead } from "@/server/services/lead.service"
import { markCartsRecoveredForEmail } from "@/server/services/abandoned-cart.service"
import { getUserById } from "@/server/services/user.service"
import { checkoutSchema } from "@/server/validators/checkout.validator"
import { checkoutPreloadSchema } from "@/server/validators/assistant.validator"
import { resolvePublishedVariantForCheckout, type PreloadCheckoutVariantResult } from "@/server/services/assistant.service"
import { getPickupStores } from "@/server/services/store.service"
import { ShippingMethodUnavailableError } from "@/server/services/shipping-methods.service"
import { buildPurchaseAttribution } from "@/server/services/attribution.service"
import { VISITOR_COOKIE } from "@/server/services/web-analytics.service"
import { consumePublicRateLimit } from "@/server/services/public-rate-limit.service"
import { signGuestOrderSuccessToken, verifyGuestOrderSuccessToken } from "@/server/services/guest-order.service"
import type { EpaycoCheckoutData } from "@/components/checkout/EpaycoButton"

interface CheckoutItem {
  productId: string
  variantId: string
  sku: string
  name: string
  quantity: number
  /** Solo informativo — el servidor recalcula el precio real desde la BD */
  unitPrice: number
}

export interface CheckoutData {
  email: string
  documentType?: "CC" | "CE" | "NIT" | "PP"
  cedula: string
  name: string
  lastName: string
  phone: string
  address: string
  apartment?: string
  city: string
  department: string
  postalCode?: string
  shippingMethod: "standard" | "express" | "pickup"
  /** Tienda donde se recoge; solo con shippingMethod "pickup". */
  pickupStoreId?: string
  paymentMethod: "epayco" | "addi"
  /** Código de cupón aplicado; el servidor lo revalida y recalcula el descuento */
  couponCode?: string
  termsAccepted?: boolean
  /** Consentimiento opcional de novedades y promociones (política §8.2) */
  marketingConsent?: boolean
  marketingConsentVersion?: string
  items: CheckoutItem[]
  /** Solo informativos — el servidor los ignora y recalcula (ver order.service) */
  subtotal: number
  shippingCost: number
  total: number
}

interface CreateOrderResult {
  success: boolean
  orderId?: string
  /** Datos para inicializar el checkout de ePayco en el cliente */
  epaycoData?: EpaycoCheckoutData
  error?: string
  code?: "AUTH_REQUIRED" | "VALIDATION_ERROR" | "ORDER_ERROR" | "SHIPPING_UNAVAILABLE"
}

export async function createOrder(data: CheckoutData): Promise<CreateOrderResult> {
  try {
    const reqHeaders = await headers()
    const session = await auth.api.getSession({ headers: reqHeaders })
    const isCustomer = Boolean(session?.user?.id && session.user.userType === "customer")
    const userId = isCustomer && session?.user?.id ? session.user.id : null

    // Si es compra como invitado, aplicamos límites de intentos por IP y por correo
    if (!userId) {
      const ipLimit = await consumePublicRateLimit("guest_order_ip", reqHeaders, {
        max: 15,
        windowMs: 60 * 60 * 1000,
      })
      if (!ipLimit.allowed) {
        return {
          success: false,
          code: "ORDER_ERROR",
          error: "Demasiados intentos de pedido desde esta conexión. Por favor intenta más tarde.",
        }
      }

      if (data.email) {
        const emailLimit = await consumePublicRateLimit("guest_order_email", reqHeaders, {
          max: 5,
          windowMs: 60 * 60 * 1000,
          subject: data.email,
        })
        if (!emailLimit.allowed) {
          return {
            success: false,
            code: "ORDER_ERROR",
            error: "Demasiados intentos de pedido para este correo. Por favor intenta más tarde.",
          }
        }
      }
    } else {
      // Cada pedido aparta unidades: una cuenta no puede acaparar el inventario.
      const customerLimit = await consumePublicRateLimit("customer_order", reqHeaders, {
        max: 15,
        windowMs: 60 * 60 * 1000,
        subject: userId,
      })
      if (!customerLimit.allowed) {
        return {
          success: false,
          code: "ORDER_ERROR",
          error: "Demasiados intentos de pedido desde esta cuenta. Por favor intenta más tarde.",
        }
      }
    }

    // Validación server-side con Zod: nunca confiar en la validación del cliente.
    const parsed = checkoutSchema.safeParse(data)
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]
      return {
        success: false,
        code: "VALIDATION_ERROR",
        error: firstIssue ? firstIssue.message : "Datos de pedido inválidos",
      }
    }
    const input = parsed.data
    // Recoger en tienda: la dirección del pedido es la de la tienda elegida, leída de la BD.
    // shortcut: no valida que esa tienda tenga la talla (se valida el stock general); usar InventoryLevel por tienda cuando el ERP lo traiga.
    const pickupStore = input.shippingMethod === "pickup"
      ? (await getPickupStores()).find((store) => store.id === input.pickupStoreId)
      : undefined
    if (input.shippingMethod === "pickup" && !pickupStore) {
      return { success: false, code: "VALIDATION_ERROR", error: "La tienda elegida no está disponible. Elige otra." }
    }
    const delivery = pickupStore
      ? { address: pickupStore.address, apartment: null, city: pickupStore.city, department: pickupStore.department ?? "", postalCode: null }
      : { address: input.address, apartment: input.apartment ?? null, city: input.city, department: input.department, postalCode: input.postalCode ?? null }
    const marketingConsentAt = input.marketingConsent ? new Date() : null
    const marketingConsentVersion = input.marketingConsent ? (input.marketingConsentVersion ?? "v2.0") : null

    // Atribución: de dónde venía la persona. Se congela en el pedido porque el
    // webhook de pago corre sin navegador y no puede leer estas cookies, y sin
    // ellas Meta recibe la compra pero no sabe de qué anuncio salió.
    const cookieStore = await cookies()
    const requestHeaders = await headers()
    const attribution = await buildPurchaseAttribution({
      visitorAnonId: cookieStore.get(VISITOR_COOKIE)?.value ?? null,
      fbc: cookieStore.get("_fbc")?.value ?? null,
      fbp: cookieStore.get("_fbp")?.value ?? null,
      userAgent: requestHeaders.get("user-agent"),
    }).catch((error: unknown) => {
      // Medir nunca puede tumbar una compra.
      console.error("[checkout] No se pudo armar la atribución del pedido:", error)
      return null
    })

    // SEGURIDAD: no se envían precios — placeOrder los resuelve desde la BD
    // y calcula subtotal, envío y total en el servidor.
    const order = await placeOrder(userId, {
      attribution,
      customerEmail: input.email,
      customerName: `${input.name} ${input.lastName}`,
      customerDocumentType: input.documentType,
      customerDocument: input.cedula,
      customerPhone: input.phone,
      paymentMethod: input.paymentMethod,
      shippingMethod: input.shippingMethod,
      couponCode: input.couponCode,
      marketingConsentAt,
      marketingConsentVersion,
      shippingAddress: {
        documentType: input.documentType,
        cedula: input.cedula,
        phone: input.phone,
        ...delivery,
        ...(pickupStore ? { pickupStoreId: pickupStore.id, pickupStoreName: pickupStore.name } : {}),
      },
      items: input.items.map((item) => ({
        productId: item.productId,
        variantId: item.variantId,
        sku: item.sku,
        productName: item.name,
        quantity: item.quantity,
      })),
    })

    // Actualiza cédula y consentimiento de marketing en el perfil del usuario autenticado
    if (userId) {
      const userUpdates: { cedula?: string; marketingConsentAt?: Date; marketingConsentVersion?: string } = {}
      if (input.cedula) {
        userUpdates.cedula = input.cedula
      }
      if (input.marketingConsent) {
        userUpdates.marketingConsentAt = marketingConsentAt!
        userUpdates.marketingConsentVersion = marketingConsentVersion!
      }
      if (Object.keys(userUpdates).length > 0) {
        prisma.user
          .update({
            where: { id: userId },
            data: userUpdates,
          })
          .catch((error: unknown) => {
            console.error("[createOrder] No se pudo actualizar el perfil del usuario:", error)
          })
      }
    }

    // El pedido se creó: los carritos abandonados de este email quedan cerrados.
    // Fire-and-forget: un fallo aquí no debe afectar la compra.
    markCartsRecoveredForEmail(input.email).catch((err) => {
      console.error("[createOrder] No se pudo marcar carrito recuperado:", err)
    })

    // Vincula el pedido al lead de WhatsApp (por cookie os_lead o teléfono) y avanza a CHECKOUT.
    // Nunca debe romper la creación del pedido si falla.
    try {
      const cookieStore = await cookies()
      const cookieLeadId = verifyLeadCookieValue(cookieStore.get(LEAD_COOKIE_NAME)?.value)
      await linkOrderToLead(order.id, {
        leadId: cookieLeadId,
        waPhone: input.phone,
        advanceToStage: "CHECKOUT",
      })
    } catch (leadError) {
      console.error("[createOrder] Error al vincular lead en checkout:", leadError)
    }

    const guestToken = !userId ? signGuestOrderSuccessToken(order.id) : undefined

    const epaycoData: EpaycoCheckoutData = {
      orderId: order.id,
      // El monto a cobrar es el total calculado en servidor, no el del cliente.
      amount: order.total,
      customerEmail: input.email,
      customerName: input.name,
      customerLastName: input.lastName,
      cedula: input.cedula,
      phone: input.phone,
      address: delivery.address,
      city: delivery.city,
      department: delivery.department,
      ...(guestToken ? { guestToken } : {}),
    }

    return { success: true, orderId: order.id, epaycoData }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error desconocido"
    if (error instanceof ShippingMethodUnavailableError) {
      // El cliente vuelve a pedir los envíos encendidos y quita el que se apagó.
      return { success: false, code: "SHIPPING_UNAVAILABLE", error: message }
    }
    if (process.env.NODE_ENV === "development") {
      console.error("[createOrder]", message)
    }
    const isCustomerFacing =
      message.startsWith("Stock") ||
      message.includes("ya no está disponible") ||
      message.includes("se agotó") ||
      message.includes("cupón")
    return {
      success: false,
      code: "ORDER_ERROR",
      error: isCustomerFacing ? message : "Error al procesar el pedido",
    }
  }
}

/**
 * Obtiene los datos del perfil del cliente autenticado para autocompletar el formulario de checkout.
 */
/** El pedido si sigue sin pagar y quien llama es su dueño (cuenta o invitado con su token firmado). */
async function findOwnedUnpaidOrder(input: { orderId: string; guestToken?: string }) {
  const orderId = typeof input?.orderId === "string" ? input.orderId.trim() : ""
  if (!orderId) return null
  const order = await getOrderById(orderId)
  if (!order || order.status !== "PENDING" || order.paymentStatus !== "PENDING") return null
  if (order.userId === null) return verifyGuestOrderSuccessToken(input.guestToken)?.orderId === order.id ? order : null
  const session = await auth.api.getSession({ headers: await headers() })
  return session?.user?.id === order.userId ? order : null
}

/** El cliente abrió ePayco: las unidades se guardan mientras termina de pagar. */
export async function holdStockWhilePaying(input: { orderId: string; guestToken?: string }): Promise<void> {
  const order = await findOwnedUnpaidOrder(input)
  if (order) await extendStockReservation(order.id)
}

/**
 * El cliente volvió a modificar sus datos: al confirmar se crea otro pedido, y
 * este no puede seguir reteniendo sus unidades ni su cupón. Con referencia de
 * la pasarela hay un pago en curso y no se toca.
 */
export async function abandonCheckoutOrder(input: { orderId: string; guestToken?: string }): Promise<void> {
  const order = await findOwnedUnpaidOrder(input)
  if (order && !order.paymentReference) await cancelUnpaidOrder(order.id)
}

export async function getCustomerCheckoutProfile(): Promise<{
  email: string
  name?: string
  lastName?: string
  phone?: string
  cedula?: string
} | null> {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session?.user?.id || session.user.userType !== "customer") return null
  const user = await getUserById(session.user.id)
  if (!user) return null
  return {
    email: user.email,
    name: user.name ?? undefined,
    lastName: user.lastName ?? undefined,
    phone: user.phone ?? undefined,
    cedula: user.cedula ?? undefined,
  }
}


/** Tiendas para "Pagar y recoger en tienda" en el checkout. Solo datos públicos (los mismos de /tiendas). */
export async function getPickupStoresAction(): Promise<{ id: string; name: string; address: string; city: string; department: string | null }[]> {
  try {
    return await getPickupStores()
  } catch (error) {
    console.error("[getPickupStoresAction]", error)
    return []
  }
}

/**
 * Precarga una variante específica en el checkout cuando el cliente llega desde
 * un enlace personalizado del asistente de WhatsApp (?variant=<id>&qty=<n>).
 * Valida stock y precio real en el servidor.
 */
export async function resolveCheckoutVariantAction(
  variantId: string,
  quantity = 1
): Promise<PreloadCheckoutVariantResult> {
  try {
    const reqHeaders = await headers()
    const limit = await consumePublicRateLimit("checkout_preload", reqHeaders, {
      max: 30,
      windowMs: 60 * 1000,
    })
    if (!limit.allowed) {
      return { ok: false, reason: "NOT_FOUND" }
    }
    const parsed = checkoutPreloadSchema.safeParse({ variantId, quantity })
    if (!parsed.success) {
      return { ok: false, reason: "NOT_FOUND" }
    }
    return await resolvePublishedVariantForCheckout(parsed.data.variantId, parsed.data.quantity)
  } catch (error) {
    console.error("[resolveCheckoutVariantAction]", error)
    return { ok: false, reason: "NOT_FOUND" }
  }
}
