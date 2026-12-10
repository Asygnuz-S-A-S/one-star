import { z } from "zod"

/** Referencia de producto: el SKU base, que también es el slug del producto (p. ej. VN000D3HY28). */
export const productReferenceSchema = z
  .string()
  .trim()
  .min(2)
  .max(60)
  .regex(/^[A-Za-z0-9._-]+$/, "La referencia solo admite letras, números, punto, guion y guion bajo.")

/** Solo fotos que ya están en la biblioteca de la tienda (Cloudinary), nunca enlaces de terceros. */
const storePhotoUrlSchema = z
  .string()
  .trim()
  .url()
  .refine(
    (value) => value.startsWith("https://res.cloudinary.com/"),
    "Solo se aceptan fotos ya subidas a la biblioteca de la tienda (https://res.cloudinary.com/…)."
  )

export const AddProductPhotosInputSchema = z.object({
  referencia: productReferenceSchema,
  /** En orden: la primera queda como foto principal si el producto no tenía fotos. */
  fotos: z.array(storePhotoUrlSchema).min(1).max(10),
  /** Publica el producto si queda con fotos y tiene stock web. */
  publicar: z.boolean().default(true),
})

export type AddProductPhotosInput = z.input<typeof AddProductPhotosInputSchema>

export const LookupProductReferencesInputSchema = z.object({
  referencias: z.array(productReferenceSchema).min(1).max(100),
})

export type LookupProductReferencesInput = z.input<typeof LookupProductReferencesInputSchema>
