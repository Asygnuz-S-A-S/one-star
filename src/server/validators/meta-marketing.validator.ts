import "server-only"

import { z } from "zod"

/** Cuenta publicitaria de Meta: solo dígitos. Se acepta pegada con el prefijo `act_`. */
export const META_AD_ACCOUNT_ID_PATTERN = /^\d{5,25}$/

/** Ids de Meta (conjunto de datos, cuenta de WhatsApp Business): solo dígitos. */
const META_NUMERIC_ID_PATTERN = /^\d{5,25}$/

/** "" → null para campos opcionales que llegan vacíos desde un formulario. */
const emptyToNull = (value: string) => (value.length === 0 ? null : value)

/** Token pegado desde Meta. Vacío = conservar el guardado. */
const accessTokenField = z
  .string()
  .trim()
  .max(1000, "El token es demasiado largo")
  .regex(/^\S*$/, "El token no lleva espacios: cópialo de nuevo")
  .transform(emptyToNull)

const optionalNumericId = (message: string) =>
  z
    .string()
    .trim()
    .pipe(z.union([z.literal(""), z.string().regex(META_NUMERIC_ID_PATTERN, message)]))
    .transform(emptyToNull)

export const MetaMarketingInputSchema = z.object({
  adAccountId: z
    .string()
    .trim()
    .transform((value) => value.replace(/^act_/i, ""))
    .pipe(
      z.union([
        z.literal(""),
        z
          .string()
          .regex(
            META_AD_ACCOUNT_ID_PATTERN,
            "El ID de la cuenta publicitaria solo lleva números (con o sin «act_»)",
          ),
      ]),
    )
    .transform(emptyToNull),
  accessToken: accessTokenField,
  clearAccessToken: z.boolean().default(false),
})

export type MetaMarketingInput = z.infer<typeof MetaMarketingInputSchema>

/**
 * API de Conversiones de mensajería (ventas de Click-to-WhatsApp). Los tres
 * campos son de solo escritura: vacío conserva lo guardado.
 */
export const MetaMessagingInputSchema = z.object({
  datasetId: optionalNumericId("El ID del conjunto de datos solo lleva números"),
  whatsappBusinessId: optionalNumericId(
    "El ID de la cuenta de WhatsApp Business solo lleva números",
  ),
  accessToken: accessTokenField,
  /** Borra las tres credenciales a la vez. */
  clear: z.boolean().default(false),
})

export type MetaMessagingInput = z.infer<typeof MetaMessagingInputSchema>
