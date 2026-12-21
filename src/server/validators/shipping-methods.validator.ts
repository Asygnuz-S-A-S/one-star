import "server-only"
import { z } from "zod"

export const ShippingMethodSwitchesInputSchema = z
  .object({
    standard: z.boolean(),
    express: z.boolean(),
  })
  .strict()

export type ShippingMethodSwitchesInput = z.infer<typeof ShippingMethodSwitchesInputSchema>
