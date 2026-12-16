import "server-only"
import { z } from "zod"

export const PaymentGatewaySwitchesInputSchema = z
  .object({
    epayco: z.boolean(),
    mercadopago: z.boolean(),
    addi: z.boolean(),
  })
  .strict()

export type PaymentGatewaySwitchesInput = z.infer<typeof PaymentGatewaySwitchesInputSchema>
