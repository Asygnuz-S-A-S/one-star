import { z } from "zod"
import {
  CART_SOURCES,
  PAYMENT_ERROR_REASONS,
  PAYMENT_PROVIDERS,
  PAYMENT_RETURN_STATUSES,
  scrubErrorDetail,
} from "@/lib/analytics/funnel-events"

/**
 * El navegador solo manda dónde estuvo. El tipo de evento, la categoría y los
 * filtros los deduce el servidor: nada de lo que llega aquí se usa como
 * verdad, y todo va recortado porque el endpoint es público.
 */
export const trackHitSchema = z.object({
  path: z.string().trim().min(1).max(500),
  query: z.string().max(1000).optional(),
  referrer: z.string().max(500).nullish(),
  /**
   * Reenvío de la URL de aterrizaje cuando la persona decide sobre las cookies.
   * No cuenta como vista: solo sirve para recuperar (o borrar) el clic del anuncio.
   */
  replay: z.literal("consent").optional(),
  /** Cuándo llegó el `fbclid` según el navegador (ms). El servidor lo acota. */
  clickedAt: z.number().int().positive().optional(),
})

export type TrackHitPayload = z.infer<typeof trackHitSchema>

// ---------------------------------------------------------------------------
// Eventos explícitos del embudo (`{ event, path, data }`).
// Esquemas estrictos: un campo de más se rechaza, así no se cuela nada que no
// sepamos que es seguro guardar (ningún dato personal).
// ---------------------------------------------------------------------------

/** Ids de nuestra base (cuid) o de catálogo: letras, números, guion y guion bajo. */
const idSchema = z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/)
const shortText = (max: number) => z.string().trim().min(1).max(max)
const money = z.number().nonnegative().max(1_000_000_000)

/**
 * Slug de producto: minúsculas, números y guiones (como las URLs de la tienda),
 * no texto libre. Admite guiones repetidos porque `slugify` puede generarlos.
 */
const productSlugSchema = z
  .string()
  .trim()
  .max(200)
  .regex(/^[a-z0-9]+(?:-+[a-z0-9]+)*$/)

const cartLineSchema = z
  .object({
    productSlug: productSlugSchema,
    productId: idSchema.optional(),
    size: shortText(40).optional(),
    color: shortText(60).optional(),
    price: money.optional(),
    quantity: z.number().int().min(1).max(99),
    source: z.enum(CART_SOURCES).optional(),
  })
  .strict()

const eventPath = z.string().trim().min(1).max(500)

export const trackEventSchema = z.discriminatedUnion("event", [
  z.object({ event: z.literal("add_to_cart"), path: eventPath, data: cartLineSchema }).strict(),
  z.object({ event: z.literal("remove_from_cart"), path: eventPath, data: cartLineSchema }).strict(),
  z
    .object({
      event: z.literal("begin_checkout"),
      path: eventPath,
      data: z.object({ items: z.number().int().min(0).max(500), value: money }).strict(),
    })
    .strict(),
  z
    .object({
      event: z.literal("order_created"),
      path: eventPath,
      data: z.object({ orderId: idSchema, total: money }).strict(),
    })
    .strict(),
  z
    .object({
      event: z.literal("payment_opened"),
      path: eventPath,
      data: z.object({ orderId: idSchema, provider: z.enum(PAYMENT_PROVIDERS) }).strict(),
    })
    .strict(),
  z
    .object({
      event: z.literal("payment_error"),
      path: eventPath,
      data: z
        .object({
          orderId: idSchema.optional(),
          provider: z.enum(PAYMENT_PROVIDERS),
          reason: z.enum(PAYMENT_ERROR_REASONS),
          // Se vuelve a limpiar aquí: el cliente no es de fiar.
          detail: z
            .string()
            .max(500)
            .optional()
            .transform((value) => scrubErrorDetail(value)),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      event: z.literal("payment_returned"),
      path: eventPath,
      data: z
        .object({ orderId: idSchema.optional(), status: z.enum(PAYMENT_RETURN_STATUSES) })
        .strict(),
    })
    .strict(),
])

export type TrackEventPayload = z.infer<typeof trackEventSchema>

/** ¿El cuerpo trae un evento explícito (y no una vista)? */
export function isExplicitEventPayload(payload: unknown): boolean {
  return typeof payload === "object" && payload !== null && "event" in payload
}
