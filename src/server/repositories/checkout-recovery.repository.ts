import "server-only"
import type { Prisma } from "@prisma/client"
import { prisma } from "../db/prisma"

/**
 * Pedidos que se crearon y nunca se pagaron (pendientes, rechazados, fallidos o
 * vencidos), para recuperarlos por WhatsApp. Trae datos personales: solo se usa
 * desde páginas de Super Admin.
 */

const unpaidOrderSelect = {
  id: true,
  createdAt: true,
  status: true,
  paymentStatus: true,
  paymentMethod: true,
  total: true,
  customerName: true,
  customerPhone: true,
  customerEmail: true,
  attributionUtmCampaign: true,
  attributionUtmTerm: true,
  attributionUtmContent: true,
  items: {
    select: {
      quantity: true,
      unitPrice: true,
      product: { select: { name: true, slug: true } },
      variant: { select: { size: true, color: true } },
    },
  },
} satisfies Prisma.OrderSelect

export type UnpaidOrderRecord = Prisma.OrderGetPayload<{ select: typeof unpaidOrderSelect }>

const unpaidWhere = (since: Date): Prisma.OrderWhereInput => ({
  paymentStatus: { not: "APPROVED" },
  createdAt: { gte: since },
})

/** Pedidos sin pago creados desde `since`, del más reciente al más viejo. */
export async function findUnpaidOrdersSince(since: Date, limit: number): Promise<UnpaidOrderRecord[]> {
  return prisma.order.findMany({
    where: unpaidWhere(since),
    orderBy: { createdAt: "desc" },
    take: limit,
    select: unpaidOrderSelect,
  })
}

export async function countUnpaidOrdersSince(since: Date): Promise<number> {
  return prisma.order.count({ where: unpaidWhere(since) })
}

export interface ApprovedOrderContact {
  createdAt: Date
  customerPhone: string | null
  customerEmail: string | null
}

/**
 * Teléfono y correo de los pedidos pagados desde `since`. Sirve para marcar a
 * quien ya compró después de dejar un pedido sin pagar y no escribirle de más.
 */
export async function findApprovedOrderContactsSince(since: Date): Promise<ApprovedOrderContact[]> {
  return prisma.order.findMany({
    where: { paymentStatus: "APPROVED", createdAt: { gte: since } },
    select: { createdAt: true, customerPhone: true, customerEmail: true },
  })
}
