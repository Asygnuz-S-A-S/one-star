import { z } from "zod"
import { CLOUDFLARE_PHOTOS_HOST, isStorePhotoUrl } from "@/lib/store-photo-host"

/** Referencia de producto: el SKU base, que también es el slug del producto (p. ej. VN000D3HY28). */
export const productReferenceSchema = z
  .string()
  .trim()
  .min(2)
  .max(60)
  .regex(/^[A-Za-z0-9._-]+$/, "La referencia solo admite letras, números, punto, guion y guion bajo.")

function isSafeHttpsUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== "https:") return false
    if (parsed.username || parsed.password) return false
    return true
  } catch {
    return false
  }
}

/** Solo fotos que ya están en la biblioteca de la tienda (Cloudinary o Cloudflare), nunca enlaces de terceros. */
const storePhotoUrlSchema = z
  .string()
  .trim()
  .url()
  .refine(
    (value) => isStorePhotoUrl(value),
    `Solo se aceptan fotos ya subidas a la biblioteca de la tienda (https://${CLOUDFLARE_PHOTOS_HOST}/… o https://res.cloudinary.com/…).`
  )

export const AddProductPhotosInputSchema = z.object({
  referencia: productReferenceSchema,
  /** En orden: la primera queda como foto principal si el producto no tenía fotos. */
  fotos: z.array(storePhotoUrlSchema).min(1).max(10),
  /** Publica el producto si queda con fotos y tiene stock web. */
  publicar: z.boolean().default(true),
  /**
   * Color de las fotos (uno de los colores de las tallas del producto). Si no se manda, se usa el
   * color con más tallas: el admin no deja guardar un producto con fotos sin color.
   */
  color: z.string().trim().min(1).max(60).optional(),
})

export type AddProductPhotosInput = z.input<typeof AddProductPhotosInputSchema>

/** Fotos que ya están en la galería del producto (pueden venir de otros dominios por importaciones viejas). */
const productPhotoUrlSchema = z
  .string()
  .trim()
  .url()
  .refine((value) => isSafeHttpsUrl(value), "La URL de la foto debe empezar por https://")

export const ReorderProductPhotosInputSchema = z.object({
  referencia: productReferenceSchema,
  /** Fotos del producto en el orden nuevo. Las que no se mandan quedan después, en su orden actual. */
  fotos: z.array(productPhotoUrlSchema).min(1).max(30),
})

export type ReorderProductPhotosInput = z.input<typeof ReorderProductPhotosInputSchema>

export const RemoveProductPhotosInputSchema = z.object({
  referencia: productReferenceSchema,
  /** Fotos a quitar de la galería del producto (el archivo sigue en la biblioteca). */
  fotos: z.array(productPhotoUrlSchema).min(1).max(30),
})

export type RemoveProductPhotosInput = z.input<typeof RemoveProductPhotosInputSchema>

export const LookupProductReferencesInputSchema = z.object({
  referencias: z.array(productReferenceSchema).min(1).max(100),
})

export type LookupProductReferencesInput = z.input<typeof LookupProductReferencesInputSchema>
