import { z } from "zod"

const idSchema = z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/)

/** Inicio del pago desde el checkout: solo el pedido y, si es invitado, su token firmado. */
export const startMercadoPagoPaymentSchema = z.object({
  orderId: idSchema,
  guestToken: z.string().trim().max(2048).optional(),
})

/**
 * Notificación de Mercado Pago. El id de la order llega en el query
 * (`data.id`) y en el cuerpo (`data.id`); el tipo, en `type`.
 */
export const mercadoPagoWebhookSchema = z.object({
  type: z.string().trim().max(64).optional(),
  dataId: idSchema,
})
