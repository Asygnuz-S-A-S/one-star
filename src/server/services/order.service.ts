import "server-only"
import type { PurchaseAttribution } from "./attribution.service"
import {
  createOrderReservingStock,
  StockReservationError,
  releaseExpiredStockReservations,
  findOrderById,
  findManyOrders,
  findOrdersByUserId,
  countOrders,
  updateOrderStatus,
  updateOrderStatusAndTracking,
  stampOrderTimeline,
  getOrderStats,
  getVariantsStock,
  getStoreVariantsStock,
  markOrderPaidWithStock,
  closeUnpaidOrder,
  findAbandonedPendingOrders,
  updateOrderCustomerData as updateOrderCustomerDataRecord,
} from "../repositories/order.repository"
import { findVariantsForPricing } from "../repositories/variant.repository"
import type { Prisma, OrderStatus, PaymentStatus } from "@prisma/client"
import { getERPAdapter } from "../erp"
import { isPickupShipping } from "@/lib/order-status"
import { STOCK_RESERVATION_MINUTES } from "@/lib/stock-reservation"
import { sendOrderConfirmationEmail, sendOrderReadyForPickupEmail, sendOrderShippedEmail } from "./email.service"
import { getShippingTrackingAdapter } from "../shipping/tracking"
import { issueAndSendGiftCardsForOrder } from "./gift-card.service"
import { DEFAULT_SHIPPING_RATES, getShippingCost, type ShippingMethod } from "@/lib/shipping"
import { getGiftCardLimits, getShippingRates } from "./store-settings.service"
import { assertShippingMethodAvailable } from "./shipping-methods.service"
import { DEFAULT_GIFT_CARD_LIMITS, isGiftCardSku, isValidGiftCardAmount } from "@/lib/gift-card"
import {
  validateCouponForOrder,
  registerCouponUsage,
  releaseCouponUsage,
  releaseCouponUsageByCode,
} from "./coupon.service"
import { isClubMember } from "./club.service"
import type { OrderCustomerDataInput } from "../validators/order.validator"

/**
 * Horas que un pedido puede permanecer PENDING sin ninguna notificación de la
 * pasarela antes de considerarse abandonado (el cliente llegó al checkout de
 * ePayco pero nunca pagó).
 */
export const ABANDONED_ORDER_TTL_HOURS = 24

export { STOCK_RESERVATION_MINUTES } from "@/lib/stock-reservation"

export interface OrderItemDTO {
  id: string
  productId: string
  productName: string
  productImage: string | null
  quantity: number
  unitPrice: number
  /** SKU de la variante comprada; null en pedidos previos a la migración sin variante. */
  sku: string | null
  /** Talla y color comprados (de la variante); null si la consulta no trae la variante o el pedido es previo. */
  size: string | null
  color: string | null
  /** Código del producto en el ERP (Mekano), para buscarlo en bodega. */
  erpId: string | null
}

export interface OrderDTO {
  id: string
  status: string
  paymentStatus: string
  paymentReference: string | null
  paidAt: string | null
  /** Motivo que dio la pasarela en su última respuesta sin pago. */
  paymentStatusReason?: string | null
  /** `late_approval` o `amount_mismatch` cuando el pago quedó para revisión a mano. */
  paymentReviewReason?: string | null
  paymentReviewAt?: string | null
  shippedAt?: string | null
  readyForPickupAt?: string | null
  deliveredAt?: string | null
  total: number
  paymentMethod: string | null
  trackingNumber: string | null
  carrier?: "ENVIA" | "OTHER" | null
  customerEmail: string | null
  customerName: string | null
  customerDocumentType?: string | null
  customerDocument?: string | null
  customerPhone?: string | null
  shippingAddress: unknown
  userId: string | null
  userEmail: string | null
  marketingConsentAt?: string | null
  marketingConsentVersion?: string | null
  createdAt: string
  updatedAt: string
  items?: OrderItemDTO[]
}

function mapToDTO(raw: {
  id: string
  status: string
  paymentStatus?: string | null
  paymentReference?: string | null
  paidAt?: Date | null
  paymentStatusReason?: string | null
  paymentReviewReason?: string | null
  paymentReviewAt?: Date | null
  shippedAt?: Date | null
  readyForPickupAt?: Date | null
  deliveredAt?: Date | null
  total: { toNumber: () => number }
  paymentMethod: string | null
  trackingNumber: string | null
  carrier?: string | null
  customerEmail: string | null
  customerName: string | null
  customerDocumentType?: string | null
  customerDocument?: string | null
  customerPhone?: string | null
  shippingAddress: unknown
  userId: string | null
  user?: { email: string } | null
  marketingConsentAt?: Date | null
  marketingConsentVersion?: string | null
  createdAt: Date
  updatedAt: Date
  items?: Array<{
    id: string
    productId: string
    product?: { name?: string; images?: Array<{ url: string }> }
    variant?: { sku: string; size?: string | null; color?: string | null; erpId?: string | null } | null
    quantity: number
    unitPrice: { toNumber: () => number }
  }>
}): OrderDTO {
  return {
    id: raw.id,
    status: raw.status,
    paymentStatus: raw.paymentStatus ?? "PENDING",
    paymentReference: raw.paymentReference ?? null,
    paidAt: raw.paidAt ? raw.paidAt.toISOString() : null,
    paymentStatusReason: raw.paymentStatusReason ?? null,
    paymentReviewReason: raw.paymentReviewReason ?? null,
    paymentReviewAt: raw.paymentReviewAt ? raw.paymentReviewAt.toISOString() : null,
    shippedAt: raw.shippedAt ? raw.shippedAt.toISOString() : null,
    readyForPickupAt: raw.readyForPickupAt ? raw.readyForPickupAt.toISOString() : null,
    deliveredAt: raw.deliveredAt ? raw.deliveredAt.toISOString() : null,
    total: raw.total.toNumber(),
    paymentMethod: raw.paymentMethod,
    trackingNumber: raw.trackingNumber,
    carrier: (raw.carrier as "ENVIA" | "OTHER" | null) ?? null,
    customerEmail: raw.customerEmail,
    customerName: raw.customerName,
    customerDocumentType: raw.customerDocumentType ?? null,
    customerDocument: raw.customerDocument ?? null,
    customerPhone: raw.customerPhone ?? null,
    shippingAddress: raw.shippingAddress,
    userId: raw.userId,
    userEmail: raw.user?.email ?? null,
    marketingConsentAt: raw.marketingConsentAt ? raw.marketingConsentAt.toISOString() : null,
    marketingConsentVersion: raw.marketingConsentVersion ?? null,
    createdAt: raw.createdAt.toISOString(),
    updatedAt: raw.updatedAt.toISOString(),
    items: raw.items
      ? raw.items.map((item) => ({
          id: item.id,
          productId: item.productId,
          productName: item.product?.name ?? "Producto desconocido",
          productImage: item.product?.images?.[0]?.url ?? null,
          quantity: item.quantity,
          unitPrice: item.unitPrice.toNumber(),
          sku: item.variant?.sku ?? null,
          size: item.variant?.size || null,
          color: item.variant?.color || null,
          erpId: item.variant?.erpId ?? null,
        }))
      : undefined,
  }
}

/**
 * Ítem del pedido tal como se persiste, con el precio resuelto en servidor.
 */
interface PricedOrderItem {
  productId: string
  variantId: string
  sku: string
  /** Id en el ERP; null cuando el producto solo existe en la web. */
  erpId: string | null
  productName: string
  quantity: number
  unitPrice: number
  categoryId: string
}

/**
 * Resuelve los precios reales desde la BD para cada ítem del carrito.
 * SEGURIDAD: los precios que envía el cliente se ignoran por completo;
 * unitPrice, sku y productName salen de la base de datos.
 */
async function priceItemsFromDatabase(
  items: { productId: string; variantId?: string; quantity: number; productName: string }[]
): Promise<PricedOrderItem[]> {
  const variantIds = items.map((i) => i.variantId).filter((id): id is string => Boolean(id))
  if (variantIds.length !== items.length) {
    throw new Error("Todos los ítems del pedido deben incluir una variante.")
  }

  const variants = await findVariantsForPricing(variantIds)
  const variantMap = new Map(variants.map((v) => [v.id, v]))

  // Tarjetas de regalo (incluidas las de monto personalizado, que no se publican):
  // solo se cobran si el monto sigue dentro de los límites del admin.
  const giftCardLimits = variants.some((v) => isGiftCardSku(v.sku))
    ? await getGiftCardLimits().catch(() => DEFAULT_GIFT_CARD_LIMITS)
    : null

  return items.map((item) => {
    const variant = item.variantId ? variantMap.get(item.variantId) : undefined
    if (!variant) {
      throw new Error(`La variante del producto "${item.productName}" ya no está disponible.`)
    }
    if (variant.productId !== item.productId) {
      throw new Error(`Datos de pedido inconsistentes para "${item.productName}".`)
    }
    const { product } = variant
    const unitPrice =
      product.isOnSale && product.salePrice !== null
        ? product.salePrice.toNumber()
        : product.basePrice.toNumber()
    if (giftCardLimits && isGiftCardSku(variant.sku) && !isValidGiftCardAmount(unitPrice, giftCardLimits)) {
      throw new Error(`La variante del producto "${item.productName}" ya no está disponible.`)
    }
    return {
      productId: product.id,
      variantId: variant.id,
      sku: variant.sku,
      erpId: variant.erpId ?? null,
      productName: product.name,
      quantity: item.quantity,
      unitPrice,
      categoryId: product.categoryId,
    }
  })
}

export async function placeOrder(
  userId: string | null,
  data: {
    /**
     * items incluye sku y productName solo como referencia del cliente;
     * el servidor resuelve precio, sku y nombre reales desde la BD.
     */
    items: {
      productId: string
      variantId?: string
      sku: string
      productName: string
      quantity: number
    }[]
    shippingMethod: ShippingMethod
    shippingAddress?: unknown
    customerName?: string
    customerEmail?: string
    customerDocumentType?: string
    customerDocument?: string
    customerPhone?: string
    carrier?: "ENVIA" | "OTHER"
    paymentMethod?: string
    /** Código de cupón; el descuento se valida y recalcula en servidor */
    couponCode?: string
    /** Consentimiento opcional de mercadeo (política §8.2) */
    marketingConsentAt?: Date | null
    marketingConsentVersion?: string | null
    /**
     * De dónde venía la persona, congelado en el pedido. Lo arma
     * `buildPurchaseAttribution` en la acción del checkout. Opcional: un pedido
     * sin atribución (el bot, un pago manual) se crea igual.
     */
    attribution?: PurchaseAttribution | null
  }
): Promise<OrderDTO> {
  // 0. SEGURIDAD: recalcula precios desde la BD. El total nunca viene del cliente.
  const pricedItems = await priceItemsFromDatabase(data.items)
  const subtotal = pricedItems.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0)
  // El envío gratis se decide sobre el subtotal antes del descuento. Un pedido
  // solo de tarjetas de regalo es digital: se entrega por correo, sin envío.
  const digitalOnly = pricedItems.every((i) => isGiftCardSku(i.sku))
  // 0.1 Un envío apagado en Admin → Configuración → Envíos no se acepta aunque el cliente lo mande.
  await assertShippingMethodAvailable(data.shippingMethod, { digitalOnly })
  const shippingRates = await getShippingRates().catch((error: unknown) => {
    console.error("[order] no se pudieron leer las tarifas de envío:", error)
    return DEFAULT_SHIPPING_RATES
  })
  const shippingCost = getShippingCost(data.shippingMethod, subtotal, { digitalOnly, rates: shippingRates })

  // 0.2 Cupón: se revalida en servidor y el descuento se recalcula desde la BD.
  let appliedCoupon: { id: string; code: string; discountAmount: number } | null = null
  if (data.couponCode) {
    const validation = await validateCouponForOrder(
      data.couponCode,
      pricedItems.map((i) => ({ categoryId: i.categoryId, unitPrice: i.unitPrice, quantity: i.quantity })),
      { isClubMember: await isClubMember(userId) }
    )
    if (!validation.valid) {
      throw new Error(`El cupón "${data.couponCode}" ya no es válido: ${validation.reason}`)
    }
    appliedCoupon = {
      id: validation.id,
      code: validation.code,
      discountAmount: validation.discountAmount,
    }
  }

  const discountAmount = appliedCoupon?.discountAmount ?? 0
  const total = subtotal - discountAmount + shippingCost

  // 0.1 Valida disponibilidad de stock ANTES de crear el pedido. Primero
  //     devuelve a la venta las reservas vencidas, para no rechazar una compra
  //     por unidades que otro cliente apartó y nunca pagó. La reserva real
  //     (atómica) ocurre al crear el pedido; esto solo da un mensaje claro.
  await releaseExpiredStockReservations(new Date()).catch((error: unknown) => {
    console.error("[order] no se pudieron liberar las reservas vencidas:", error)
  })
  const variantIds = pricedItems.map((i) => i.variantId)

  if (variantIds.length > 0) {
    const stocks = await getVariantsStock(variantIds)
    const stockMap = new Map(stocks.map((s) => [s.id, s.stock]))
    for (const item of pricedItems) {
      const available = stockMap.get(item.variantId) ?? 0
      if (available < item.quantity) {
        throw new Error(`Stock local insuficiente para "${item.productName}".`)
      }
    }
  }

  // 0.2 Recoger en tienda: si esa tienda lleva el inventario de la talla, debe
  //     alcanzar. Una talla sin fila en la tienda no bloquea: se valida contra el
  //     stock general (0.1), como cualquier tienda sin inventario cargado.
  const pickupStoreId =
    data.shippingMethod === "pickup" && typeof data.shippingAddress === "object" && data.shippingAddress !== null
      ? (data.shippingAddress as Record<string, unknown>).pickupStoreId
      : undefined
  if (typeof pickupStoreId === "string" && variantIds.length > 0) {
    const { stockByVariant } = await getStoreVariantsStock(pickupStoreId, variantIds)
    for (const item of pricedItems) {
      const storeStock = stockByVariant.get(item.variantId)
      if (storeStock !== undefined && storeStock < item.quantity) {
        throw new Error(`Stock insuficiente en la tienda elegida para "${item.productName}". Elige otra tienda o envío a domicilio.`)
      }
    }
  }

  // 0.5 Validación de Stock en Tiempo Real (JIT) contra el ERP. Solo aplica a
  //     variantes vinculadas al ERP (erpId): las tarjetas de regalo y los
  //     productos cargados a mano no existen allá y Loggro los reportaría como
  //     agotados, bloqueando la compra.
  const erp = getERPAdapter()
  const erpItemsToValidate = pricedItems
    .filter((i) => i.erpId !== null)
    .map((i) => ({ sku: i.sku, qty: i.quantity }))
  if (erp.validateStock && erpItemsToValidate.length > 0) {
    const isValidInERP = await erp.validateStock(erpItemsToValidate)

    if (!isValidInERP) {
      throw new Error(`Lo sentimos, el stock de uno o más productos se agotó en la tienda principal justo ahora. Por favor actualiza tu carrito.`)
    }
  }

  // El shippingAddress registrado refleja el costo y descuento calculados en servidor
  const shippingAddress = {
    ...(typeof data.shippingAddress === "object" && data.shippingAddress !== null
      ? (data.shippingAddress as Record<string, unknown>)
      : {}),
    shippingMethod: data.shippingMethod,
    shippingCost,
    ...(appliedCoupon
      ? {
          couponId: appliedCoupon.id,
          couponCode: appliedCoupon.code,
          couponDiscount: appliedCoupon.discountAmount,
        }
      : {}),
  }

  const rawPhone = data.customerPhone
    ?? (typeof data.shippingAddress === "object" && data.shippingAddress && "phone" in data.shippingAddress
      ? String((data.shippingAddress as Record<string, unknown>).phone)
      : null)
  const customerPhone = rawPhone ? rawPhone.replace(/\D/g, "").slice(-10) : null

  const rawDocument = data.customerDocument
    ?? (typeof data.shippingAddress === "object" && data.shippingAddress && "cedula" in data.shippingAddress
      ? String((data.shippingAddress as Record<string, unknown>).cedula)
      : null)
  const customerDocument = rawDocument ? rawDocument.replace(/\D/g, "") : null

  const customerDocumentType = data.customerDocumentType
    ?? (typeof data.shippingAddress === "object" && data.shippingAddress && "documentType" in data.shippingAddress
      ? String((data.shippingAddress as Record<string, unknown>).documentType)
      : customerDocument
        ? "CC"
        : null)

  const carrier = data.carrier ?? "ENVIA"

  const orderInput: Prisma.OrderCreateInput = {
    ...(userId ? { user: { connect: { id: userId } } } : {}),
    total,
    shippingAddress: shippingAddress as Prisma.InputJsonValue,
    customerName: data.customerName,
    customerEmail: data.customerEmail,
    customerDocumentType: customerDocumentType || null,
    customerDocument: customerDocument || null,
    customerPhone: customerPhone || null,
    carrier,
    paymentMethod: data.paymentMethod,
    marketingConsentAt: data.marketingConsentAt ?? null,
    marketingConsentVersion: data.marketingConsentVersion ?? null,
    ...(data.attribution ?? {}),
    items: {
      create: pricedItems.map((i) => ({
        product: { connect: { id: i.productId } },
        variant: { connect: { id: i.variantId } },
        quantity: i.quantity,
        unitPrice: i.unitPrice,
      })),
    },
  }

  // 0.9 Reserva el uso del cupón ANTES de crear el pedido: el incremento es
  //     condicional (no supera maxUses), así dos compras concurrentes no
  //     exceden el tope. Si el pedido luego falla, se libera el uso.
  if (appliedCoupon) {
    const usageRegistered = await registerCouponUsage(appliedCoupon.id)
    if (!usageRegistered) {
      throw new Error(`El cupón "${appliedCoupon.code}" ya no es válido: alcanzó su límite de usos`)
    }
  }

  // 1. Persiste el pedido y aparta sus unidades en la misma transacción: el
  //    stock baja ya y vuelve a la venta si nadie empieza a pagar en
  //    STOCK_RESERVATION_MINUTES (ver releaseExpiredStockReservations).
  const reservedUntil = new Date(Date.now() + STOCK_RESERVATION_MINUTES * 60 * 1000)
  let order: Awaited<ReturnType<typeof createOrderReservingStock>>
  try {
    order = await createOrderReservingStock(
      orderInput,
      pricedItems.map((i) => ({ variantId: i.variantId, quantity: i.quantity })),
      reservedUntil
    )
  } catch (error) {
    if (appliedCoupon) {
      await releaseCouponUsage(appliedCoupon.id)
    }
    if (error instanceof StockReservationError) {
      const item = pricedItems.find((i) => i.variantId === error.variantId)
      throw new Error(`Alguien más acaba de comprar la última unidad de "${item?.productName ?? "un producto de tu carrito"}". Actualiza tu carrito.`)
    }
    throw error
  }

  // 2. Un pedido recién creado permanece PENDING (pago sin confirmar): todavía
  //    no genera movimientos en el ERP ni correo de confirmación. Ambos ocurren
  //    únicamente cuando la pasarela confirma el pago (ver payment.service).

  return mapToDTO(order)
}

/**
 * Envía al cliente el correo de confirmación de compra. Solo tiene sentido
 * para pedidos con pago aprobado; se llama desde la confirmación de pago y
 * desde el reenvío manual del admin.
 */
export async function sendOrderConfirmation(order: OrderDTO): Promise<void> {
  if (!order.customerEmail) return
  const shipping = (order.shippingAddress ?? {}) as Record<string, unknown>
  const pickupStore =
    shipping.shippingMethod === "pickup" && typeof shipping.pickupStoreName === "string"
      ? { name: shipping.pickupStoreName, address: [shipping.address, shipping.city].filter(Boolean).join(", ") }
      : undefined
  await sendOrderConfirmationEmail({
    email: order.customerEmail,
    name: order.customerName ?? undefined,
    orderId: order.id,
    items: (order.items ?? []).map((i) => ({
      productName: i.productName,
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      size: i.size,
      color: i.color,
      sku: i.sku,
    })),
    total: order.total,
    pickupStore,
  })
}

export async function resendOrderConfirmation(id: string): Promise<void> {
  const order = await getOrderById(id)
  if (!order) throw new Error("Pedido no encontrado.")
  if (order.paymentStatus !== "APPROVED") {
    throw new Error("Solo se puede reenviar la confirmación de un pedido con pago aprobado.")
  }
  if (!order.customerEmail) throw new Error("El pedido no tiene correo del cliente.")
  await sendOrderConfirmation(order)
}

export async function getOrderById(id: string): Promise<OrderDTO | null> {
  const order = await findOrderById(id)
  return order ? mapToDTO(order) : null
}

export async function getRecentOrders(take: number = 20): Promise<OrderDTO[]> {
  const orders = await findManyOrders(take)
  return orders.map(mapToDTO)
}

export async function getUserOrders(userId: string): Promise<OrderDTO[]> {
  const orders = await findOrdersByUserId(userId)
  return orders.map(mapToDTO)
}

/**
 * Filtros del listado administrativo. `ALL` son las ventas reales (pago
 * aprobado, en cualquier estado logístico); `UNPAID` agrupa todo lo que nunca
 * se pagó: pendientes de pago, rechazados, fallidos y vencidos.
 */
export const ADMIN_ORDER_FILTERS = [
  "ALL",
  "PAID",
  "SHIPPED",
  "DELIVERED",
  "CANCELLED",
  "UNPAID",
] as const
export type AdminOrderFilter = (typeof ADMIN_ORDER_FILTERS)[number]

export function isAdminOrderFilter(value: string): value is AdminOrderFilter {
  return (ADMIN_ORDER_FILTERS as readonly string[]).includes(value)
}

export function buildAdminOrdersWhere(filter: AdminOrderFilter, q: string): Prisma.OrderWhereInput {
  const where: Prisma.OrderWhereInput = {}
  switch (filter) {
    case "ALL":
      where.paymentStatus = "APPROVED"
      break
    case "UNPAID":
      where.paymentStatus = { not: "APPROVED" }
      break
    case "CANCELLED":
      // Solo cancelaciones de ventas reales; un pago rechazado vive en UNPAID.
      where.status = "CANCELLED"
      where.paymentStatus = "APPROVED"
      break
    default:
      where.status = filter as OrderStatus
  }
  if (q) {
    where.OR = [
      { customerEmail: { contains: q, mode: "insensitive" } },
      { customerName: { contains: q, mode: "insensitive" } },
    ]
  }
  return where
}

export async function getAdminOrders(
  filter: AdminOrderFilter,
  q: string,
  page: number,
  pageSize: number
) {
  const where = buildAdminOrdersWhere(filter, q)

  const [rows, total] = await Promise.all([
    findManyOrders(pageSize, (page - 1) * pageSize, where),
    countOrders(where),
  ])

  return { orders: rows.map(mapToDTO), total }
}

export async function getOrderTabCounts(tabs: readonly AdminOrderFilter[]) {
  return Promise.all(tabs.map((tab) => countOrders(buildAdminOrdersWhere(tab, ""))))
}

/**
 * Libera el uso del cupón que se reservó al crear un pedido que no se pagó.
 * Prefiere el id (estable aunque el admin renombre el código); el código es
 * el respaldo para pedidos creados antes de guardar el id.
 */
async function releaseOrderCoupon(shippingAddress: unknown): Promise<void> {
  if (typeof shippingAddress !== "object" || shippingAddress === null) return
  const { couponId, couponCode } = shippingAddress as { couponId?: unknown; couponCode?: unknown }
  if (typeof couponId === "string" && couponId) {
    await releaseCouponUsage(couponId)
    return
  }
  if (typeof couponCode === "string" && couponCode) {
    await releaseCouponUsageByCode(couponCode)
  }
}

/**
 * Cierra un pedido cuyo pago no se concretó. El estado logístico pasa a
 * CANCELLED y `paymentStatus` registra el motivo (REJECTED / FAILED / EXPIRED).
 * Devuelve `false` si el pedido ya estaba cerrado o su pago está aprobado.
 */
export async function closeOrderWithoutPayment(
  id: string,
  reason: Exclude<PaymentStatus, "APPROVED" | "PENDING">
): Promise<boolean> {
  const order = await findOrderById(id)
  if (!order) throw new Error("Pedido no encontrado.")
  if (order.paymentStatus === "APPROVED") {
    throw new Error("El pedido tiene el pago aprobado; no se puede cerrar como no pagado.")
  }
  const closed = await closeUnpaidOrder(id, reason)
  if (closed) await releaseOrderCoupon(order.shippingAddress)
  return closed
}

/**
 * Cancelación manual desde el admin de un pedido que nunca se pagó. Conserva
 * el motivo que ya hubiera registrado la pasarela (rechazado / fallido); si no
 * hubo ninguno, queda como vencido sin pago.
 */
export async function cancelUnpaidOrder(id: string): Promise<void> {
  const order = await findOrderById(id)
  if (!order) throw new Error("Pedido no encontrado.")
  const reason =
    order.paymentStatus === "REJECTED" || order.paymentStatus === "FAILED"
      ? order.paymentStatus
      : "EXPIRED"
  await closeOrderWithoutPayment(id, reason)
}

/**
 * Vence los pedidos abandonados: PENDING, sin ninguna notificación de la
 * pasarela y más antiguos que `ABANDONED_ORDER_TTL_HOURS`. Devuelve los ids
 * que quedaron cerrados. Pensado para el cron diario.
 */
/**
 * Devuelve a la venta las unidades de los pedidos cuya reserva venció sin que
 * el cliente empezara a pagar. El pedido sigue PENDING: si el pago llega
 * después, se descuenta de nuevo al aprobarse (si aún hay stock).
 */
export async function releaseStockReservations(now: Date = new Date()): Promise<string[]> {
  return releaseExpiredStockReservations(now)
}

export async function expireAbandonedOrders(now: Date = new Date()): Promise<string[]> {
  const before = new Date(now.getTime() - ABANDONED_ORDER_TTL_HOURS * 60 * 60 * 1000)
  const stale = await findAbandonedPendingOrders(before)
  const expired: string[] = []
  for (const order of stale) {
    const closed = await closeUnpaidOrder(order.id, "EXPIRED")
    if (!closed) continue
    await releaseOrderCoupon(order.shippingAddress)
    expired.push(order.id)
  }
  return expired
}

export async function changeOrderStatus(
  id: string,
  status: OrderStatus
): Promise<void> {
  // Al pasar a PAID se descuenta el stock de forma transaccional.
  if (status === "PAID") {
    await markOrderPaidWithStock(id)
    return
  }
  await updateOrderStatus(id, status)
}

export async function changeOrderStatusAndTracking(
  id: string,
  status: string,
  trackingNumber?: string,
  carrier?: "ENVIA" | "OTHER" | null
): Promise<void> {
  if (status === "PAID") {
    if (carrier !== undefined) {
      await markOrderPaidWithStock(id, trackingNumber, carrier)
    } else {
      await markOrderPaidWithStock(id, trackingNumber)
    }
    // Marcar como pagado a mano (transferencia) también debe entregar las
    // tarjetas de regalo. Es idempotente: si el webhook ya las emitió, no repite.
    const paid = await getOrderById(id)
    if (paid) {
      issueAndSendGiftCardsForOrder(paid).catch((error: unknown) => {
        console.error(`[order] Emisión de tarjeta(s) de regalo falló para pedido ${id}:`, error)
      })
    }
    return
  }
  if (status === "CANCELLED") {
    // Cancelar un pedido sin pago confirmado registra el motivo y libera el
    // cupón; cancelar una venta real solo cambia el estado logístico.
    const order = await findOrderById(id)
    if (!order) throw new Error("Pedido no encontrado.")
    if (order.paymentStatus !== "APPROVED") {
      await cancelUnpaidOrder(id)
      return
    }
  }
  // Solo se avisa el despacho la primera vez que pasa a SHIPPED (editar la guía después no reenvía).
  const current = status === "SHIPPED" ? await findOrderById(id) : null
  const wasShipped = status === "SHIPPED" ? current?.status === "SHIPPED" : true
  if (carrier !== undefined) {
    await updateOrderStatusAndTracking(id, status, trackingNumber, carrier)
  } else {
    await updateOrderStatusAndTracking(id, status, trackingNumber)
  }
  // Fechas del timeline: «Enviado» en un pedido de recoger en tienda significa «Listo para recoger».
  if (status === "SHIPPED") {
    await stampOrderTimeline(id, isPickupShipping(current?.shippingAddress) ? "readyForPickupAt" : "shippedAt")
  } else if (status === "DELIVERED") {
    await stampOrderTimeline(id, "deliveredAt")
  }
  if (!wasShipped) {
    notifyOrderShipped(id).catch((error: unknown) => {
      console.error(`[order] Correo de despacho del pedido ${id} falló:`, error)
    })
  }
}

/** Enlace de rastreo de la guía; con otra transportadora no hay enlace confiable. */
export function orderTrackingUrl(order: { trackingNumber: string | null; carrier?: string | null }): string | null {
  const guide = order.trackingNumber?.trim()
  if (!guide || order.carrier === "OTHER") return null
  return getShippingTrackingAdapter(order.carrier).buildTrackingUrl(guide)
}

/** Correo «tu pedido va en camino» o, si recoge en tienda, «ya puedes recogerlo». Fire-and-forget desde el cambio de estado. */
export async function notifyOrderShipped(id: string): Promise<void> {
  const order = await getOrderById(id)
  if (!order?.customerEmail) return
  if (isPickupShipping(order.shippingAddress)) {
    const shipping = order.shippingAddress as Record<string, unknown>
    await sendOrderReadyForPickupEmail({
      email: order.customerEmail,
      name: order.customerName ?? undefined,
      orderId: order.id,
      storeName: typeof shipping.pickupStoreName === "string" ? shipping.pickupStoreName : "nuestra tienda",
      storeAddress: [shipping.address, shipping.city].filter((v) => typeof v === "string" && v).join(", "),
    })
    return
  }
  const guide = order.trackingNumber?.trim() || null
  await sendOrderShippedEmail({
    email: order.customerEmail,
    name: order.customerName ?? undefined,
    orderId: order.id,
    carrierLabel: guide ? (order.carrier === "OTHER" ? null : "Envía") : null,
    trackingNumber: guide,
    trackingUrl: orderTrackingUrl(order),
  })
}

/**
 * Edita los datos de contacto y envío de un pedido desde el admin. Conserva
 * en `shippingAddress` los campos calculados en servidor (método y costo de
 * envío, cupón), que no se editan a mano.
 */
export async function updateOrderCustomerData(
  id: string,
  input: OrderCustomerDataInput
): Promise<void> {
  const order = await findOrderById(id)
  if (!order) throw new Error("Pedido no encontrado.")

  const current =
    typeof order.shippingAddress === "object" && order.shippingAddress !== null
      ? (order.shippingAddress as Record<string, unknown>)
      : {}

  const shippingAddress = {
    ...current,
    ...(input.customerDocumentType !== undefined ? { documentType: input.customerDocumentType } : {}),
    ...(input.cedula !== undefined ? { cedula: input.cedula } : {}),
    phone: input.phone,
    address: input.address,
    apartment: input.apartment ?? null,
    city: input.city,
    department: input.department,
    postalCode: input.postalCode ?? null,
  }

  const updateData: Parameters<typeof updateOrderCustomerDataRecord>[1] = {
    customerName: input.customerName,
    customerEmail: input.customerEmail,
    shippingAddress: shippingAddress as Prisma.InputJsonValue,
  }
  if (input.customerDocumentType !== undefined) {
    updateData.customerDocumentType = input.customerDocumentType
  }
  if (input.cedula !== undefined) {
    updateData.customerDocument = input.cedula ? input.cedula.replace(/\D/g, "") : null
  }
  if (input.phone !== undefined) {
    updateData.customerPhone = input.phone ? input.phone.replace(/\D/g, "").slice(-10) : null
  }

  await updateOrderCustomerDataRecord(id, updateData)
}

export async function getDashboardOrderStats() {
  return getOrderStats()
}
