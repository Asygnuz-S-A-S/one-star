import "server-only"
import {
  getPaymentGatewaySwitchesRecord,
  updateStoreSettingsRecord,
} from "@/server/repositories/store-settings.repository"
import { isMercadoPagoAvailable } from "@/server/services/mercadopago-payment.service"
import { getAddiCredentials } from "@/server/services/addi-payment.service"
import type { PaymentGatewaySwitchesInput } from "@/server/validators/payment-gateways.validator"

/**
 * Interruptores de las pasarelas de pago (Admin → Configuración → Pasarelas de pago).
 * Una pasarela se ofrece en el checkout solo si está encendida aquí Y el servidor
 * tiene sus credenciales. Apagarla no toca los pedidos que ya se pagaron ni los
 * webhooks: solo impide ofrecerla e iniciar pagos nuevos con ella.
 */
export type PaymentGateway = "epayco" | "mercadopago" | "addi"

export interface PaymentGatewaySwitches {
  epayco: boolean
  mercadopago: boolean
  addi: boolean
}

export const PAYMENT_GATEWAY_LABELS: Record<PaymentGateway, string> = {
  epayco: "ePayco",
  mercadopago: "Mercado Pago",
  addi: "Addi",
}

export async function getPaymentGatewaySwitches(): Promise<PaymentGatewaySwitches> {
  const row = await getPaymentGatewaySwitchesRecord()
  return {
    epayco: row.paymentEpaycoEnabled,
    mercadopago: row.paymentMercadoPagoEnabled,
    addi: row.paymentAddiEnabled,
  }
}

export async function isPaymentGatewayEnabled(gateway: PaymentGateway): Promise<boolean> {
  const switches = await getPaymentGatewaySwitches()
  return switches[gateway]
}

/** Si el servidor tiene lo necesario para cobrar con cada pasarela (variables de entorno). */
export function getPaymentGatewayCredentialsStatus(): PaymentGatewaySwitches {
  return {
    epayco: Boolean(process.env.NEXT_PUBLIC_EPAYCO_PUBLIC_KEY?.trim()),
    mercadopago: isMercadoPagoAvailable(),
    addi: getAddiCredentials() !== null,
  }
}

/**
 * Lo que el checkout puede ofrecer: encendida y con credenciales. Addi además
 * depende del monto del pedido, que se evalúa aparte.
 */
export async function getCheckoutPaymentOptions(): Promise<PaymentGatewaySwitches> {
  const switches = await getPaymentGatewaySwitches()
  const credentials = getPaymentGatewayCredentialsStatus()
  return {
    epayco: switches.epayco,
    mercadopago: switches.mercadopago && credentials.mercadopago,
    addi: switches.addi,
  }
}

export interface PaymentGatewayAdminItem {
  key: PaymentGateway
  label: string
  enabled: boolean
  configured: boolean
}

export async function getPaymentGatewaysForAdmin(): Promise<PaymentGatewayAdminItem[]> {
  const switches = await getPaymentGatewaySwitches()
  const credentials = getPaymentGatewayCredentialsStatus()
  return (Object.keys(PAYMENT_GATEWAY_LABELS) as PaymentGateway[]).map((key) => ({
    key,
    label: PAYMENT_GATEWAY_LABELS[key],
    enabled: switches[key],
    configured: credentials[key],
  }))
}

export class PaymentGatewaysError extends Error {}

/**
 * Guarda los interruptores. Siempre debe quedar al menos una pasarela que de
 * verdad pueda cobrar (encendida y con credenciales); si no, el checkout se
 * quedaría sin forma de pagar.
 */
export async function updatePaymentGatewaySwitches(
  input: PaymentGatewaySwitchesInput
): Promise<PaymentGatewaySwitches> {
  const credentials = getPaymentGatewayCredentialsStatus()
  const canCharge = (Object.keys(input) as PaymentGateway[]).some((key) => input[key] && credentials[key])
  if (!canCharge) {
    throw new PaymentGatewaysError(
      "Deja encendida al menos una pasarela que tenga sus credenciales cargadas; si no, nadie podría pagar."
    )
  }
  const updated = await updateStoreSettingsRecord({
    paymentEpaycoEnabled: input.epayco,
    paymentMercadoPagoEnabled: input.mercadopago,
    paymentAddiEnabled: input.addi,
  })
  return {
    epayco: updated.paymentEpaycoEnabled,
    mercadopago: updated.paymentMercadoPagoEnabled,
    addi: updated.paymentAddiEnabled,
  }
}
