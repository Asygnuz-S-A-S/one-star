import { z } from "zod"
import { canUseNextImageOptimization } from "@/lib/image-optimization"
import { parseReferences } from "@/lib/size-guide-match"

/**
 * Guía de tallas por referencia. `references` llega como texto del admin (comas, espacios o
 * saltos de línea) o como lista, y se normaliza a códigos en mayúsculas sin repetir.
 */
export const sizeGuideInputSchema = z.object({
  name: z.string().trim().min(2, "Escribe un nombre para la guía.").max(120),
  brandId: z
    .string()
    .trim()
    .max(40)
    .optional()
    .nullable()
    .transform((value) => value || null),
  imageUrl: z
    .string()
    .trim()
    .min(1, "Sube o elige la imagen de la tabla.")
    .refine((value) => canUseNextImageOptimization(value), {
      message: "La imagen debe venir de la biblioteca de la tienda (Cloudinary o fotos de One Star) o ser una ruta interna.",
    }),
  chartText: z
    .string()
    .trim()
    .max(4000)
    .optional()
    .nullable()
    .transform((value) => value || null),
  note: z
    .string()
    .trim()
    .max(500)
    .optional()
    .nullable()
    .transform((value) => value || null),
  references: z
    .union([z.string(), z.array(z.string())])
    .transform((value) => parseReferences(Array.isArray(value) ? value.join(" ") : value))
    .refine((refs) => refs.length > 0, { message: "Escribe al menos una referencia (el código del producto)." }),
  isActive: z.boolean().default(true),
})

export type SizeGuideInput = z.infer<typeof sizeGuideInputSchema>
