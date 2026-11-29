import "server-only"
import { z } from "zod"

const id = z.string().trim().min(1).max(64)

/**
 * Stock por tienda física (para recoger en tienda). Dos modos, uno a la vez:
 * - `cantidad`: el mismo número en todas las tallas.
 * - `copiarStockWeb: true`: cada talla queda con su propio stock web/general.
 * Sin listas = todas las tiendas activas / todos los productos (con cantidad, solo los publicados).
 */
export const SetStoreStockInputSchema = z
  .object({
    cantidad: z.number().int().min(0).max(999).optional(),
    copiarStockWeb: z.boolean().optional(),
    tiendaIds: z.array(id).max(50).optional(),
    productoIds: z.array(id).max(5000).optional(),
  })
  .refine((v) => (v.cantidad !== undefined) !== (v.copiarStockWeb === true), {
    message: "Indica una cantidad o copiarStockWeb: true (no ambos).",
  })

export type SetStoreStockInput = z.input<typeof SetStoreStockInputSchema>
