import "server-only"
import { prisma } from "@/server/db/prisma"

/** La tabla tiene un único registro; este es su id fijo. */
export const STORE_SETTINGS_ID = "default"

export interface StoreSettingsPatch {
  storeName?: string
  contactEmail?: string | null
  whatsapp?: string | null
  metaPixelId?: string | null
  metaAccessToken?: string | null
  metaTestEventCode?: string | null
  metaPixelEnabled?: boolean
  metaAdAccountId?: string | null
  metaMarketingToken?: string | null
  metaWhatsappDatasetId?: string | null
  metaWhatsappBusinessId?: string | null
  metaMessagingToken?: string | null
  catalogSource?: string
  freeShippingThreshold?: number
  standardShippingCost?: number
  expressShippingCost?: number
  shippingStandardEnabled?: boolean
  shippingExpressEnabled?: boolean
  legalName?: string | null
  taxId?: string | null
  legalAddress?: string | null
  contactPhone?: string | null
  hideImagelessProducts?: boolean
  hideEmptySale?: boolean
  newArrivalDays?: number
  chatEnabled?: boolean
  chatWelcome?: string | null
  whatsappBotEnabled?: boolean
  paymentEpaycoEnabled?: boolean
  paymentMercadoPagoEnabled?: boolean
  paymentAddiEnabled?: boolean
  giftCardMinAmount?: number
  giftCardMaxAmount?: number
  giftCardValidityMonths?: number
  clubHeadline?: string | null
  clubIntro?: string | null
  clubBenefits?: string | null
  clubWelcomeSubject?: string | null
  clubWelcomeBody?: string | null
  footerLinks?: string | null
  bottomNav?: string | null
  deliveryMinDays?: number
  deliveryMaxDays?: number
  expressDeliveryMinDays?: number
  expressDeliveryMaxDays?: number
  pickupReadyMinDays?: number | null
  pickupReadyMaxDays?: number | null
  legalCity?: string | null
  commercialRegistry?: string | null
  dataProtectionEmail?: string | null
  termsDocumentUrl?: string | null
  privacyDocumentUrl?: string | null
  returnsDocumentUrl?: string | null
  giftCardAmounts?: string | null
}

/** Devuelve el registro único; lo crea con los defaults del schema si no existe. */
export async function findStoreSettings() {
  return prisma.storeSettings.upsert({
    where: { id: STORE_SETTINGS_ID },
    update: {},
    create: { id: STORE_SETTINGS_ID },
  })
}

/** Lectura sin escritura para páginas públicas: `null` si el registro aún no existe. */
export async function findStoreSettingsReadOnly() {
  return prisma.storeSettings.findUnique({ where: { id: STORE_SETTINGS_ID } })
}

/** Estado del suiche global del bot de WhatsApp (activo por defecto si aún no existe fila). */
export async function getWhatsappBotEnabledRecord(): Promise<boolean> {
  const row = await prisma.storeSettings.findUnique({
    where: { id: STORE_SETTINGS_ID },
    select: { whatsappBotEnabled: true },
  })
  return row?.whatsappBotEnabled ?? true
}

/** Interruptores de las pasarelas de pago (todas encendidas si aún no existe fila). */
export async function getPaymentGatewaySwitchesRecord(): Promise<{
  paymentEpaycoEnabled: boolean
  paymentMercadoPagoEnabled: boolean
  paymentAddiEnabled: boolean
}> {
  const row = await prisma.storeSettings.findUnique({
    where: { id: STORE_SETTINGS_ID },
    select: { paymentEpaycoEnabled: true, paymentMercadoPagoEnabled: true, paymentAddiEnabled: true },
  })
  return {
    paymentEpaycoEnabled: row?.paymentEpaycoEnabled ?? true,
    paymentMercadoPagoEnabled: row?.paymentMercadoPagoEnabled ?? true,
    paymentAddiEnabled: row?.paymentAddiEnabled ?? true,
  }
}

/** Interruptores de los envíos a domicilio (los dos encendidos si aún no existe fila). */
export async function getShippingMethodSwitchesRecord(): Promise<{
  shippingStandardEnabled: boolean
  shippingExpressEnabled: boolean
}> {
  const row = await prisma.storeSettings.findUnique({
    where: { id: STORE_SETTINGS_ID },
    select: { shippingStandardEnabled: true, shippingExpressEnabled: true },
  })
  return {
    shippingStandardEnabled: row?.shippingStandardEnabled ?? true,
    shippingExpressEnabled: row?.shippingExpressEnabled ?? true,
  }
}

export async function updateStoreSettingsRecord(patch: StoreSettingsPatch) {
  return prisma.storeSettings.upsert({
    where: { id: STORE_SETTINGS_ID },
    update: patch,
    create: { id: STORE_SETTINGS_ID, ...patch },
  })
}
