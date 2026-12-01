import "server-only"
import { z } from "zod"

const id = z.string().trim().min(1).max(64)

/** Descuento parejo por marca. `porcentaje: 0` quita la oferta y deja el precio lleno. */
export const SetBrandDiscountInputSchema = z.object({
  porcentaje: z.number().int().min(0).max(90),
  marcaIds: z.array(id).min(1).max(20),
  /** Por defecto no toca productos que ya tienen un descuento MAYOR (p. ej. un -30 % puesto a mano). */
  respetarMayorDescuento: z.boolean().default(true),
})

export type SetBrandDiscountInput = z.input<typeof SetBrandDiscountInputSchema>
