import { STOCK_RESERVATION_MAX_HOURS, STOCK_RESERVATION_PAYMENT_MINUTES } from "@/lib/stock-reservation"
import {
  planBackingTransfer,
  planReservationBacking,
  unitsToReturn,
  type ReservedLine,
} from "@/lib/reservation-backing"
import "server-only"
import { prisma } from "../db/prisma"
import type { Prisma, OrderStatus, PaymentStatus, ShippingCarrier } from "@prisma/client"

export async function createOrder(data: Prisma.OrderCreateInput) {
  return prisma.order.create({
    data,
    include: { items: true },
  })
}

/** Lanzado cuando otra compra se llevó las últimas unidades mientras se creaba el pedido. */
export class StockReservationError extends Error {
  constructor(public readonly variantId: string) {
    super(`Stock insuficiente para reservar la variante ${variantId}.`)
    this.name = "StockReservationError"
  }
}

/**
 * Crea el pedido y aparta sus unidades en la misma transacción: el stock baja
 * ya, mientras el cliente paga. El decremento es condicional (stock >= cantidad)
 * sobre la fila bloqueada, así dos compras de la última unidad no pasan ambas.
 */
export async function createOrderReservingStock(
  data: Prisma.OrderCreateInput,
  items: { variantId: string; quantity: number }[],
  reservedUntil: Date
) {
  return prisma.$transaction(async (tx) => {
    for (const item of items) {
      const reserved = await tx.variant.updateMany({
        where: { id: item.variantId, stock: { gte: item.quantity } },
        data: { stock: { decrement: item.quantity } },
      })
      if (reserved.count === 0) throw new StockReservationError(item.variantId)
    }
    return tx.order.create({
      data: { ...data, stockReserved: items.length > 0, stockReservedUntil: items.length > 0 ? reservedUntil : null },
      include: { items: true },
    })
  })
}

/**
 * Devuelve a la venta las unidades apartadas por un pedido sin pago. El flag
 * se apaga con un UPDATE condicional: si el pago o otra liberación ya lo
 * consumió, no se suma nada (nunca se devuelve dos veces).
 * Solo vuelven las unidades respaldadas: las que la última carga de stock dijo
 * que ya no existen (`unbackedQuantity`) no se suman, o la web ofrecería una
 * talla fantasma hasta la siguiente carga.
 */
async function releaseReservedStock(tx: Prisma.TransactionClient, orderId: string): Promise<boolean> {
  const released = await tx.order.updateMany({
    where: { id: orderId, stockReserved: true, paymentStatus: { not: "APPROVED" } },
    data: { stockReserved: false },
  })
  if (released.count === 0) return false
  const items = await tx.orderItem.findMany({
    where: { orderId },
    select: { variantId: true, quantity: true, unbackedQuantity: true },
  })
  for (const item of items) {
    if (!item.variantId) continue
    const units = unitsToReturn(item)
    if (units === 0) continue
    await tx.variant.update({ where: { id: item.variantId }, data: { stock: { increment: units } } })
  }
  return true
}

type ReservationClient = Prisma.TransactionClient

async function rebalanceReservationBackingWith(
  tx: ReservationClient,
  fileStockByVariant: ReadonlyMap<string, number>
): Promise<number> {
  const rows = await tx.orderItem.findMany({
    where: { variantId: { not: null }, order: { stockReserved: true } },
    select: { id: true, variantId: true, quantity: true, unbackedQuantity: true, order: { select: { createdAt: true } } },
  })
  const lines: ReservedLine[] = rows.flatMap((row) =>
    row.variantId
      ? [
          {
            id: row.id,
            variantId: row.variantId,
            quantity: row.quantity,
            unbackedQuantity: row.unbackedQuantity,
            orderCreatedAt: row.order.createdAt,
          },
        ]
      : []
  )
  const plan = planReservationBacking(lines, fileStockByVariant)
  for (const change of plan.changes) {
    // Condicional: si la reserva se liberó o se pagó mientras tanto, la línea ya no se toca.
    await tx.orderItem.updateMany({
      where: { id: change.id, order: { stockReserved: true } },
      data: { unbackedQuantity: change.unbackedQuantity },
    })
  }
  return plan.unbackedUnits
}

/**
 * Después de escribir el stock desde un archivo (Mekano, Excel o ERP), recalcula
 * cuántas unidades apartadas por pedidos sin pagar siguen existiendo en bodega.
 * `fileStockByVariant` son las existencias del archivo por variante, ANTES de
 * restar lo apartado. Lo que el archivo ya no respalda queda marcado para que,
 * al liberar la reserva, no vuelva a la venta. Devuelve las unidades sin respaldo.
 * Con `tx` corre dentro de esa transacción; si no, abre una propia.
 */
export async function rebalanceReservationBacking(
  fileStockByVariant: ReadonlyMap<string, number>,
  tx?: ReservationClient
): Promise<number> {
  if (fileStockByVariant.size === 0) return 0
  if (tx) return rebalanceReservationBackingWith(tx, fileStockByVariant)
  return prisma.$transaction((client) => rebalanceReservationBackingWith(client, fileStockByVariant))
}

/**
 * Al pagarse un pedido con unidades sin respaldo, esas unidades se toman de otra
 * reserva de la misma talla que sí tenía respaldo (las unidades son iguales):
 * así, si esa otra reserva se libera después, no devuelve una unidad que ya se
 * vendió. Si no hay otra reserva, es una venta de algo que el último archivo
 * dio por agotado: se avisa en el log para revisarla a mano.
 */
async function transferBackingOnPayment(
  tx: Prisma.TransactionClient,
  orderId: string,
  items: ReadonlyArray<{ variantId: string | null; unbackedQuantity: number }>
): Promise<void> {
  for (const item of items) {
    if (!item.variantId || !(item.unbackedQuantity > 0)) continue
    const others = await tx.orderItem.findMany({
      where: { variantId: item.variantId, orderId: { not: orderId }, order: { stockReserved: true } },
      select: { id: true, quantity: true, unbackedQuantity: true, order: { select: { createdAt: true } } },
    })
    const { changes, leftover } = planBackingTransfer(
      item.unbackedQuantity,
      others.map((other) => ({
        id: other.id,
        quantity: other.quantity,
        unbackedQuantity: other.unbackedQuantity,
        orderCreatedAt: other.order.createdAt,
      }))
    )
    for (const change of changes) {
      await tx.orderItem.update({ where: { id: change.id }, data: { unbackedQuantity: change.unbackedQuantity } })
    }
    if (leftover > 0) {
      console.error(
        `[stock] Pedido ${orderId} pagado con ${leftover} unidad(es) de la variante ${item.variantId} que la última carga de stock dio por agotadas — revisar a mano`
      )
    }
  }
}

/**
 * Pedidos que apartaron stock y nadie empezó a pagar (sin referencia de la
 * pasarela) antes de que venciera la reserva. Con una referencia, el pago
 * está en curso (PSE o efectivo pendiente) y la reserva se mantiene hasta que
 * la pasarela lo resuelva, con un tope de STOCK_RESERVATION_MAX_HOURS. Si el
 * pago llega después del tope, se descuenta al aprobarse como cualquier pedido
 * sin reserva.
 */
export async function releaseExpiredStockReservations(now: Date): Promise<string[]> {
  const expired = await prisma.order.findMany({
    where: {
      stockReserved: true,
      paymentStatus: "PENDING",
      OR: [
        { paymentReference: null, stockReservedUntil: { lt: now } },
        {
          paymentReference: { not: null },
          createdAt: { lt: new Date(now.getTime() - STOCK_RESERVATION_MAX_HOURS * 60 * 60 * 1000) },
        },
      ],
    },
    select: { id: true },
  })
  const released: string[] = []
  for (const { id } of expired) {
    if (await releaseOrderStockReservation(id)) released.push(id)
  }
  return released
}

/** Devuelve a la venta las unidades de un pedido sin pago. Sin reserva activa no hace nada. */
export async function releaseOrderStockReservation(orderId: string): Promise<boolean> {
  return prisma.$transaction((tx) => releaseReservedStock(tx, orderId))
}

/**
 * El cliente abrió la pasarela: la referencia solo llega con el primer aviso de
 * ePayco, así que sin esto la reserva vencería con el pago a medias. El plazo
 * se cuenta desde la creación del pedido, por eso repetirlo no alarga la reserva.
 */
export async function extendStockReservation(orderId: string): Promise<void> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { createdAt: true } })
  if (!order) return
  await prisma.order.updateMany({
    where: { id: orderId, stockReserved: true, paymentStatus: "PENDING" },
    data: { stockReservedUntil: new Date(order.createdAt.getTime() + STOCK_RESERVATION_PAYMENT_MINUTES * 60 * 1000) },
  })
}

/**
 * Unidades apartadas hoy por variante. El Excel y el ERP traen las existencias
 * físicas, que incluyen lo apartado: quien las escriba debe restarlas o la
 * reserva se pierde y al liberarla se sumaría una unidad que no existe.
 */
export async function getReservedQuantities(): Promise<Map<string, number>> {
  const rows = await prisma.orderItem.groupBy({
    by: ["variantId"],
    where: { variantId: { not: null }, order: { stockReserved: true } },
    _sum: { quantity: true },
  })
  return new Map(rows.flatMap((row) => (row.variantId ? [[row.variantId, row._sum.quantity ?? 0] as const] : [])))
}

export async function findOrderById(id: string) {
  return prisma.order.findUnique({
    where: { id },
    include: {
      items: { include: { product: true, variant: true } },
      user: true,
    },
  })
}

export async function findManyOrders(
  take?: number,
  skip?: number,
  where?: Prisma.OrderWhereInput
) {
  return prisma.order.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take,
    skip,
    include: {
      items: { include: { product: true, variant: true } },
      user: true,
    },
  })
}

export async function findOrdersByUserId(userId: string) {
  return prisma.order.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    include: {
      items: {
        include: {
          product: {
            select: {
              id: true,
              name: true,
              slug: true,
              images: { select: { url: true, alt: true }, take: 1 },
            },
          },
        },
      },
    },
  })
}

export async function countOrders(where?: Prisma.OrderWhereInput): Promise<number> {
  return prisma.order.count({ where })
}

export async function updateOrderStatus(id: string, status: OrderStatus) {
  return prisma.order.update({ where: { id }, data: { status } })
}

export async function updateOrderStatusAndTracking(
  id: string,
  status: string,
  trackingNumber?: string,
  carrier?: ShippingCarrier | null
) {
  return prisma.order.update({
    where: { id },
    data: {
      status: status as OrderStatus,
      ...(trackingNumber !== undefined ? { trackingNumber } : {}),
      ...(carrier !== undefined ? { carrier } : {}),
    },
  })
}

/**
 * Registra el desenlace de un pago que NO fue aprobado (rechazo, fallo,
 * vencimiento o cancelación manual de un pedido sin pagar). Solo afecta
 * pedidos cuyo pago sigue sin confirmar: un pedido ya APPROVED nunca se
 * degrada por esta vía. Devuelve `true` si la fila cambió.
 */
export async function closeUnpaidOrder(
  id: string,
  paymentStatus: Exclude<PaymentStatus, "APPROVED">
): Promise<boolean> {
  // Cerrar y devolver las unidades apartadas van juntos: o pasan ambos o ninguno.
  return prisma.$transaction(async (tx) => {
    const result = await tx.order.updateMany({
      where: { id, paymentStatus: { not: "APPROVED" }, status: { not: "CANCELLED" } },
      data: { status: "CANCELLED", paymentStatus },
    })
    if (result.count === 0) return false
    await releaseReservedStock(tx, id)
    return true
  })
}

/**
 * Pedidos PENDING creados antes de `before` que nunca recibieron ninguna
 * notificación de la pasarela (sin `paymentReference`): el cliente abrió el
 * checkout de ePayco pero no completó el pago.
 */
export async function findAbandonedPendingOrders(before: Date) {
  return prisma.order.findMany({
    where: {
      status: "PENDING",
      paymentStatus: "PENDING",
      paymentReference: null,
      createdAt: { lt: before },
    },
    select: { id: true, shippingAddress: true },
  })
}

export interface OrderCustomerDataUpdate {
  customerName: string
  customerEmail: string
  customerDocumentType?: string | null
  customerDocument?: string | null
  customerPhone?: string | null
  shippingAddress: Prisma.InputJsonValue
}

export async function updateOrderCustomerData(id: string, data: OrderCustomerDataUpdate) {
  return prisma.order.update({ where: { id }, data })
}

/**
 * Devuelve el stock actual de las variantes solicitadas.
 * Usado para validar disponibilidad antes de crear un pedido.
 */
/**
 * Stock de unas variantes en una tienda física. Solo devuelve las tallas que SÍ
 * tienen inventario cargado en esa tienda: una talla ausente no significa
 * "agotada", significa "esta tienda no lleva el inventario de esta talla", y ahí
 * no hay con qué validar (se cae al stock general). Medir si la tienda lleva
 * inventario contándole todas las filas bloqueaba la recogida de cualquier talla
 * sin cargar en cuanto la tienda tenía una sola fila.
 */
export async function getStoreVariantsStock(storeLocationId: string, variantIds: string[]) {
  const levels = await prisma.inventoryLevel.findMany({
    where: { storeLocationId, variantId: { in: variantIds } },
    select: { variantId: true, stock: true },
  })
  return { stockByVariant: new Map(levels.map((l) => [l.variantId, l.stock])) }
}

export async function getVariantsStock(variantIds: string[]) {
  const variants = await prisma.variant.findMany({
    where: { id: { in: variantIds } },
    select: { id: true, stock: true, sku: true },
  })
  return variants.map(v => ({
    id: v.id,
    stock: v.stock,
    sku: v.sku
  }))
}

/**
 * Refleja la venta en el desglose por sede: descuenta de las tiendas con más
 * existencias hasta cubrir la cantidad. `Variant.stock` sigue siendo la fuente
 * transaccional; el ERP vuelve a alinear el desglose en la próxima sincronización.
 */
async function decrementStoreInventory(
  tx: Prisma.TransactionClient,
  variantId: string,
  quantity: number
): Promise<void> {
  const levels = await tx.inventoryLevel.findMany({
    where: { variantId, storeLocationId: { not: null }, stock: { gt: 0 } },
    orderBy: { stock: "desc" },
    select: { id: true, stock: true },
  })
  let remaining = quantity
  for (const level of levels) {
    if (remaining <= 0) break
    const taken = Math.min(level.stock, remaining)
    await tx.inventoryLevel.update({
      where: { id: level.id },
      data: { stock: { decrement: taken } },
    })
    remaining -= taken
  }
}

/**
 * Marca un pedido como PAID (pago APPROVED con `paidAt`) y descuenta el stock
 * de cada variante dentro de una transacción. Re-valida el stock para evitar
 * sobreventa por condiciones de carrera. Idempotente: si el pedido ya está
 * PAID no descuenta de nuevo.
 */
export async function markOrderPaidWithStock(
  id: string,
  trackingNumber?: string,
  carrier?: ShippingCarrier | null
) {
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id },
      include: { items: true },
    })
    if (!order) throw new Error("Pedido no encontrado.")

    // Idempotencia: no descontar dos veces si ya estaba pagado.
    if (order.status === "PAID") {
      if (trackingNumber !== undefined || carrier !== undefined) {
        return tx.order.update({
          where: { id },
          data: {
            ...(trackingNumber !== undefined ? { trackingNumber } : {}),
            ...(carrier !== undefined ? { carrier } : {}),
          },
        })
      }
      return order
    }

    // Reclama la transición → PAID de forma atómica ANTES de tocar el stock.
    // La lectura de arriba no basta: la transacción corre en READ COMMITTED, así
    // que dos reintentos concurrentes del webhook de ePayco pueden leer ambos el
    // estado previo. El UPDATE condicional bloquea la fila y reevalúa el WHERE,
    // de modo que solo una transacción afecta una fila y descuenta existencias.
    const claimed = await tx.order.updateMany({
      where: { id, status: { not: "PAID" } },
      data: {
        status: "PAID",
        paymentStatus: "APPROVED",
        paidAt: new Date(),
        ...(trackingNumber !== undefined ? { trackingNumber } : {}),
        ...(carrier !== undefined ? { carrier } : {}),
      },
    })
    if (claimed.count === 0) {
      // Otra entrega ganó la carrera y ya descontó el stock.
      return tx.order.findUniqueOrThrow({ where: { id } })
    }

    // Si el checkout apartó las unidades, ya están descontadas: se consume la
    // reserva en vez de restar otra vez. Condicional, para no chocar con una
    // liberación por vencimiento que corra al mismo tiempo.
    const consumedReservation = await tx.order.updateMany({
      where: { id, stockReserved: true },
      data: { stockReserved: false },
    })
    const alreadyDiscounted = consumedReservation.count === 1
    if (alreadyDiscounted) await transferBackingOnPayment(tx, id, order.items)

    for (const item of order.items) {
      if (!item.variantId) continue
      if (alreadyDiscounted) {
        await decrementStoreInventory(tx, item.variantId, item.quantity)
        continue
      }
      // Decremento condicional: el propio UPDATE revalida las existencias sobre
      // la fila bloqueada, así dos ventas simultáneas no dejan el stock negativo.
      const decremented = await tx.variant.updateMany({
        where: { id: item.variantId, stock: { gte: item.quantity } },
        data: { stock: { decrement: item.quantity } },
      })
      if (decremented.count === 0) {
        // Revierte la reclamación de PAID junto con el resto de la transacción.
        throw new Error(
          `Stock insuficiente para completar el pedido (variante ${item.variantId}).`
        )
      }
      await decrementStoreInventory(tx, item.variantId, item.quantity)
    }

    return tx.order.findUniqueOrThrow({ where: { id } })
  })
}

/**
 * Métricas del dashboard. Solo cuentan como pedidos los que tienen el pago
 * confirmado; los "pendientes" son ventas pagadas que aún no se despachan.
 */
export async function getOrderStats() {
  const [total, pending] = await Promise.all([
    prisma.order.count({ where: { paymentStatus: "APPROVED" } }),
    prisma.order.count({ where: { status: "PAID" } }),
  ])

  const revenueResult = await prisma.order.aggregate({
    _sum: { total: true },
    where: { paymentStatus: "APPROVED", status: { not: "CANCELLED" } },
  })

  return {
    totalCount: total,
    pendingCount: pending,
    revenue: revenueResult._sum.total?.toNumber() ?? 0,
  }
}

export async function updateOrderPaymentReference(id: string, paymentReference: string) {
  return prisma.order.update({ where: { id }, data: { paymentReference } })
}

/**
 * Pedidos que ya tienen guardada esta referencia de la pasarela. Una referencia
 * (`ref_payco`) es una transacción y pertenece a un solo pedido: el webhook la
 * usa para no aceptar la misma transacción sobre otro pedido.
 */
export async function findOrdersByPaymentReference(paymentReference: string) {
  return prisma.order.findMany({
    where: { paymentReference },
    select: { id: true, status: true, paymentStatus: true },
    take: 5,
  })
}

export async function updateOrderPaymentMethod(id: string, paymentMethod: string) {
  return prisma.order.update({ where: { id }, data: { paymentMethod } })
}

/**
 * Vincula los pedidos anteriores de un correo invitado a la cuenta creada.
 * Solo afecta pedidos donde userId sea null.
 */
export async function linkGuestOrdersByEmail(email: string, userId: string): Promise<number> {
  const result = await prisma.order.updateMany({
    where: {
      customerEmail: { equals: email.trim(), mode: "insensitive" },
      userId: null,
    },
    data: { userId },
  })
  return result.count
}

export async function findGuestOrdersByEmail(email: string) {
  return prisma.order.findMany({
    where: {
      customerEmail: { equals: email.trim(), mode: "insensitive" },
      userId: null,
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      customerName: true,
      customerEmail: true,
      customerPhone: true,
      customerDocument: true,
      createdAt: true,
    },
  })
}


/**
 * Pedidos cuyo id termina en el número corto que ve el cliente (últimos 8
 * caracteres). Lo usa la consulta pública de seguimiento, que además exige el correo.
 * shortcut: `endsWith` recorre la tabla (sin índice); con decenas de miles de pedidos, guardar el número corto en una columna indexada.
 */
export async function findOrdersByShortNumber(shortNumber: string) {
  return prisma.order.findMany({
    where: { id: { endsWith: shortNumber, mode: "insensitive" } },
    include: { items: { include: { product: true, variant: true } }, user: true },
    take: 5,
  })
}

export type OrderTimelineField = "shippedAt" | "readyForPickupAt" | "deliveredAt"

/** Guarda la fecha de un paso del recorrido solo la primera vez (volver a guardar el estado no la mueve). */
export async function stampOrderTimeline(id: string, field: OrderTimelineField) {
  return prisma.order.updateMany({ where: { id, [field]: null }, data: { [field]: new Date() } })
}

/**
 * Datos de atribución del pedido para la API de Conversiones. Van aparte del
 * `OrderDTO` a propósito: `fbc`, `fbp` y el user-agent son identificadores de
 * rastreo y el DTO viaja a la interfaz.
 */
export async function findOrderAttribution(id: string) {
  return prisma.order.findUnique({
    where: { id },
    select: {
      id: true,
      metaFbc: true,
      metaFbp: true,
      metaUserAgent: true,
      metaMessagingEventAt: true,
      attributionUtmId: true,
      attributionUtmCampaign: true,
      lead: { select: { ctwaClid: true } },
    },
  })
}

/**
 * Marca que ya se le avisó a Meta de esta venta por el canal de mensajería y
 * dice si esta llamada fue la que lo logró. El UPDATE es condicional sobre
 * `metaMessagingEventAt: null`, así que entre dos notificaciones simultáneas de
 * la pasarela solo una gana y el evento sale una sola vez. Hace falta porque
 * Meta no deduplica los eventos de mensajería.
 */
export async function claimMetaMessagingEvent(id: string): Promise<boolean> {
  const claimed = await prisma.order.updateMany({
    where: { id, metaMessagingEventAt: null },
    data: { metaMessagingEventAt: new Date() },
  })
  return claimed.count === 1
}

/** Guarda el motivo que dio la pasarela en su última respuesta sin pago. */
export async function updateOrderPaymentStatusReason(id: string, paymentStatusReason: string) {
  return prisma.order.update({ where: { id }, data: { paymentStatusReason } })
}

/**
 * Marca un pedido para revisión de pago a mano y dice si esta llamada fue la
 * que lo marcó. El UPDATE es condicional sobre `paymentReviewAt: null`, así que
 * si la pasarela repite la notificación el aviso al admin sale una sola vez.
 */
export async function claimOrderPaymentReview(
  id: string,
  paymentReviewReason: string,
  paymentStatusReason: string | null,
): Promise<boolean> {
  const claimed = await prisma.order.updateMany({
    where: { id, paymentReviewAt: null },
    data: {
      paymentReviewReason,
      paymentReviewAt: new Date(),
      ...(paymentStatusReason ? { paymentStatusReason } : {}),
    },
  })
  return claimed.count === 1
}

/** Pedidos creados desde `since`, agrupados por pasarela y estado del pago. */
export async function groupOrdersByPaymentOutcome(since: Date) {
  const rows = await prisma.order.groupBy({
    by: ["paymentMethod", "paymentStatus"],
    where: { createdAt: { gte: since } },
    _count: { _all: true },
  })
  return rows.map((row) => ({
    paymentMethod: row.paymentMethod,
    paymentStatus: row.paymentStatus,
    orders: row._count._all,
  }))
}

/** Motivos de la pasarela en pedidos rechazados o fallidos desde `since`. */
export async function groupPaymentFailureReasons(since: Date) {
  const rows = await prisma.order.groupBy({
    by: ["paymentMethod", "paymentStatusReason"],
    where: {
      createdAt: { gte: since },
      paymentStatus: { in: ["REJECTED", "FAILED"] },
    },
    _count: { _all: true },
  })
  return rows.map((row) => ({
    paymentMethod: row.paymentMethod,
    reason: row.paymentStatusReason,
    orders: row._count._all,
  }))
}

/** Pedidos marcados para revisión de pago desde `since`, los más recientes primero. */
export async function findOrdersNeedingPaymentReview(since: Date, take: number) {
  return prisma.order.findMany({
    where: { paymentReviewAt: { gte: since } },
    orderBy: { paymentReviewAt: "desc" },
    take,
    select: {
      id: true,
      status: true,
      paymentMethod: true,
      paymentReference: true,
      paymentReviewReason: true,
      paymentReviewAt: true,
      paymentStatusReason: true,
      total: true,
    },
  })
}
