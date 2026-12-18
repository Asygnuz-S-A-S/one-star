import "server-only"
import { z } from "zod"

/** Filtro de la descarga de fotos en ZIP: el id de una marca, o todas las marcas si no viene. */
export const productPhotoDownloadQuerySchema = z.object({
  marca: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/, "La marca no es válida.")
    .optional(),
})

export type ProductPhotoDownloadQuery = z.infer<typeof productPhotoDownloadQuerySchema>
