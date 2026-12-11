import "server-only"
import type { OrderStatus, PaymentStatus } from "@prisma/client"
import { buildColombiaWhatsappUrl } from "@/lib/whatsapp"
import {
  countUnpaidOrdersSince,
  findApprovedOrderContactsSince,
  findUnpaidOrdersSince,
  type ApprovedOrderContact,
  type UnpaidOrderRecord,
} from "../repositories/checkout-recovery.repository"
import {
  findCheckoutWithoutOrderByCampaign,
  type CheckoutWithoutOrderRow,
} from "../repositories/funnel-analytics.repository"

/**
 * Carritos abandonados con nombre y teléfono: pedidos creados en el checkout que
 * nunca se pagaron, con el enlace de WhatsApp listo para escribirle a la persona.
 * Son datos personales: la página que los muestra exige Super Admin.
 */

export const RECOVERY_WINDOWS = [1, 7, 30] as const
export type RecoveryWindow = (typeof RECOVERY_WINDOWS)[number]
export const DEFAULT_RECOVERY_WINDOW: RecoveryWindow = 7
/** Tope de filas: es una lista para trabajar a mano, no un reporte. */
export const RECOVERY_LIST_LIMIT = 200

const DAY_MS = 24 * 60 * 60 * 1000

export function parseRecoveryWindow(raw: string | undefined | null): RecoveryWindow {
  const parsed = Number(raw)
  return (RECOVERY_WINDOWS as readonly number[]).includes(parsed)
    ? (parsed as RecoveryWindow)
    : DEFAULT_RECOVERY_WINDOW
}

export const PAYMENT_STATUS_LABELS: Record<Exclude<PaymentStatus, "APPROVED">, string> = {
  PENDING: "Pendiente",
  REJECTED: "Rechazado",
  FAILED: "Fallido",
  EXPIRED: "Vencido",
}

export interface RecoveryOrderItem {
  name: string
  slug: string
  size: string | null
  color: string | null
  quantity: number
}

export interface RecoveryOrderRow {
  id: string
  /** Número corto que ve el cliente (#ABCD1234). */
  reference: string
  createdAt: Date
  customerName: string | null
  phone: string | null
  whatsappUrl: string | null
  items: RecoveryOrderItem[]
  total: number
  paymentStatus: PaymentStatus
  paymentStatusLabel: string
  /** `CANCELLED` = la persona volvió a editar sus datos o se cerró a mano. */
  orderStatus: OrderStatus
  paymentMethod: string | null
  utmCampaign: string | null
  utmTerm: string | null
  utmContent: string | null
  /** Esa persona (mismo teléfono o correo) pagó otro pedido después: no hace falta escribirle. */
  paidLater: boolean
}

export interface CheckoutRecoveryReport {
  days: RecoveryWindow
  orders: RecoveryOrderRow[]
  /** Pedidos sin pago en la ventana (puede ser más que los listados). */
  total: number
  /** Personas anónimas que abrieron el checkout y no crearon pedido, por campaña. */
  checkoutWithoutOrder: CheckoutWithoutOrderRow[]
}

export function orderReference(orderId: string): string {
  return orderId.slice(-8).toUpperCase()
}

function firstName(fullName: string | null): string {
  const first = (fullName ?? "").trim().split(/\s+/)[0] ?? ""
  return first.length > 0 && first.length <= 40 ? first : ""
}

/** Mensaje corto para abrir la conversación; la asesora lo ajusta antes de enviar. */
export function buildRecoveryMessage(customerName: string | null, reference: string): string {
  const name = firstName(customerName)
  const greeting = name ? `Hola ${name}` : "Hola"
  return `${greeting}, te escribimos de One Star. Vimos que tu pedido #${reference} quedó sin pagar. ¿Te ayudamos a terminarlo?`
}

/** Últimos 10 dígitos: así 573001234567 y 3001234567 son el mismo celular. */
function phoneKey(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "")
  return digits.length >= 7 ? digits.slice(-10) : null
}

function emailKey(email: string | null | undefined): string | null {
  const clean = (email ?? "").trim().toLowerCase()
  return clean.length > 0 ? clean : null
}

/**
 * ¿La misma persona pagó un pedido creado después de este? Se cruza por
 * teléfono o correo, sin importar mayúsculas ni el indicativo.
 */
export function markPaidLater(
  order: Pick<UnpaidOrderRecord, "createdAt" | "customerPhone" | "customerEmail">,
  approved: ApprovedOrderContact[],
): boolean {
  const phone = phoneKey(order.customerPhone)
  const email = emailKey(order.customerEmail)
  if (!phone && !email) return false
  return approved.some(
    (paid) =>
      paid.createdAt.getTime() > order.createdAt.getTime() &&
      ((phone !== null && phoneKey(paid.customerPhone) === phone) ||
        (email !== null && emailKey(paid.customerEmail) === email)),
  )
}

export function toRecoveryRow(order: UnpaidOrderRecord, approved: ApprovedOrderContact[]): RecoveryOrderRow {
  const reference = orderReference(order.id)
  const paymentStatus = order.paymentStatus
  return {
    id: order.id,
    reference,
    createdAt: order.createdAt,
    customerName: order.customerName,
    phone: order.customerPhone,
    whatsappUrl: buildColombiaWhatsappUrl(
      order.customerPhone,
      buildRecoveryMessage(order.customerName, reference),
    ),
    items: order.items.map((item) => ({
      name: item.product.name,
      slug: item.product.slug,
      size: item.variant?.size ?? null,
      color: item.variant?.color ?? null,
      quantity: item.quantity,
    })),
    total: Number(order.total),
    paymentStatus,
    paymentStatusLabel:
      paymentStatus === "APPROVED" ? "Aprobado" : PAYMENT_STATUS_LABELS[paymentStatus],
    orderStatus: order.status,
    paymentMethod: order.paymentMethod,
    utmCampaign: order.attributionUtmCampaign,
    utmTerm: order.attributionUtmTerm,
    utmContent: order.attributionUtmContent,
    paidLater: markPaidLater(order, approved),
  }
}

export async function getCheckoutRecoveryReport(
  days: RecoveryWindow = DEFAULT_RECOVERY_WINDOW,
  now: Date = new Date(),
): Promise<CheckoutRecoveryReport> {
  const since = new Date(now.getTime() - days * DAY_MS)
  const [orders, total, approved, checkoutWithoutOrder] = await Promise.all([
    findUnpaidOrdersSince(since, RECOVERY_LIST_LIMIT),
    countUnpaidOrdersSince(since),
    findApprovedOrderContactsSince(since),
    findCheckoutWithoutOrderByCampaign(since, 25),
  ])

  return {
    days,
    orders: orders.map((order) => toRecoveryRow(order, approved)),
    total,
    checkoutWithoutOrder,
  }
}
