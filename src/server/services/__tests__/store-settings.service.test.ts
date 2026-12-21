import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

vi.mock("@/server/repositories/store-settings.repository", () => ({
  findStoreSettings: vi.fn(),
  findStoreSettingsReadOnly: vi.fn(),
  updateStoreSettingsRecord: vi.fn(),
}))

vi.mock("@/server/repositories/site-content.repository", () => ({
  getCatalogSettingsRecord: vi.fn(async () => ({ groupColorsInCatalog: true })),
  upsertCatalogSettingsRecord: vi.fn(async () => ({})),
}))

import {
  getMetaAdsSettings,
  getMetaConversionsCredentials,
  getMetaMarketingCredentials,
  getMetaPixelPublicConfig,
  maskSecret,
  updateMetaMarketingSettings,
  updateMetaMessagingSettings,
  getPublicStoreInfo,
  getHomeDeliveryPromise,
  getPublicStorefrontConfig,
  getStoreSettings,
  updateMetaPixelSettings,
} from "../store-settings.service"
import {
  findStoreSettings,
  findStoreSettingsReadOnly,
  updateStoreSettingsRecord,
} from "@/server/repositories/store-settings.repository"

const mockFind = vi.mocked(findStoreSettings)
const mockUpdate = vi.mocked(updateStoreSettingsRecord)

const rawSettings = {
  id: "default",
  storeName: "One Star",
  contactEmail: "hola@onestar.co",
  whatsapp: "+573001234567",
  metaPixelId: "123456789012345",
  metaAccessToken: "EAAB-secret-token-9876",
  metaTestEventCode: "TEST1",
  metaAdAccountId: null,
  metaMarketingToken: null,
  metaWhatsappDatasetId: null,
  metaWhatsappBusinessId: null,
  metaMessagingToken: null,
  metaPixelEnabled: true,
  catalogSource: "ARCHIVO",
  freeShippingThreshold: 200_000,
  standardShippingCost: 15_000,
  expressShippingCost: 25_000,
  legalName: null,
  taxId: null,
  legalAddress: null,
  contactPhone: null,
  hideImagelessProducts: true,
  hideEmptySale: true,
  newArrivalDays: 30,
  chatEnabled: true,
  chatWelcome: null,
  whatsappBotEnabled: true,
  paymentEpaycoEnabled: true,
  paymentMercadoPagoEnabled: true,
  paymentAddiEnabled: true,
  shippingStandardEnabled: true,
  shippingExpressEnabled: true,
  giftCardMinAmount: 20_000,
  giftCardMaxAmount: 2_000_000,
  giftCardValidityMonths: 12,
  clubHeadline: null,
  clubIntro: null,
  clubBenefits: null,
  clubWelcomeSubject: null,
  clubWelcomeBody: null,
  footerLinks: null,
  bottomNav: null,
  deliveryMinDays: 3,
  deliveryMaxDays: 5,
  expressDeliveryMinDays: 1,
  expressDeliveryMaxDays: 2,
  pickupReadyMinDays: null,
  pickupReadyMaxDays: null,
  legalCity: null,
  commercialRegistry: null,
  dataProtectionEmail: null,
  termsDocumentUrl: null,
  privacyDocumentUrl: null,
  returnsDocumentUrl: null,
  giftCardAmounts: null,
  updatedAt: new Date("2026-09-04T00:00:00Z"),
}

beforeEach(() => {
  vi.clearAllMocks()
  mockFind.mockResolvedValue(rawSettings)
  mockUpdate.mockResolvedValue(rawSettings)
})

describe("getStoreSettings", () => {
  it("nunca expone el token completo, solo una pista", async () => {
    const dto = await getStoreSettings()

    expect(dto.hasMetaAccessToken).toBe(true)
    expect(dto.metaAccessTokenHint).toBe("9876")
    expect(JSON.stringify(dto)).not.toContain("EAAB-secret")
  })
})

describe("updateMetaPixelSettings", () => {
  const input = {
    enabled: true,
    pixelId: "123456789012345",
    accessToken: null,
    clearAccessToken: false,
    testEventCode: null,
  }

  it("conserva el token guardado cuando el campo llega vacío", async () => {
    await updateMetaPixelSettings(input)

    expect(mockUpdate).toHaveBeenCalledWith({
      metaPixelEnabled: true,
      metaPixelId: "123456789012345",
      metaTestEventCode: null,
    })
  })

  it("reemplaza el token cuando llega uno nuevo", async () => {
    await updateMetaPixelSettings({ ...input, accessToken: "nuevo-token" })

    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ metaAccessToken: "nuevo-token" }),
    )
  })

  it("borra el token cuando se pide explícitamente, aunque llegue uno nuevo", async () => {
    await updateMetaPixelSettings({
      ...input,
      accessToken: "nuevo-token",
      clearAccessToken: true,
    })

    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ metaAccessToken: null }),
    )
  })
})

describe("getMetaPixelPublicConfig", () => {
  it("devuelve solo el ID cuando el píxel está activo", async () => {
    await expect(getMetaPixelPublicConfig()).resolves.toEqual({
      pixelId: "123456789012345",
    })
  })

  it("devuelve null si el píxel está desactivado", async () => {
    mockFind.mockResolvedValue({ ...rawSettings, metaPixelEnabled: false })

    await expect(getMetaPixelPublicConfig()).resolves.toBeNull()
  })

  it("devuelve null si falta el ID aunque esté activado", async () => {
    mockFind.mockResolvedValue({ ...rawSettings, metaPixelId: null })

    await expect(getMetaPixelPublicConfig()).resolves.toBeNull()
  })
})

describe("getMetaConversionsCredentials", () => {
  it("entrega ID, token y código de prueba cuando todo está configurado", async () => {
    await expect(getMetaConversionsCredentials()).resolves.toEqual({
      pixelId: "123456789012345",
      accessToken: "EAAB-secret-token-9876",
      testEventCode: "TEST1",
    })
  })

  it("devuelve null sin token", async () => {
    mockFind.mockResolvedValue({ ...rawSettings, metaAccessToken: null })

    await expect(getMetaConversionsCredentials()).resolves.toBeNull()
  })

  it("devuelve null con el píxel desactivado aunque haya token", async () => {
    mockFind.mockResolvedValue({ ...rawSettings, metaPixelEnabled: false })

    await expect(getMetaConversionsCredentials()).resolves.toBeNull()
  })
})

describe("getPublicStoreInfo", () => {
  it("lee sin escribir y devuelve nombre y WhatsApp", async () => {
    vi.mocked(findStoreSettingsReadOnly).mockResolvedValue(rawSettings as never)

    expect(await getPublicStoreInfo()).toEqual({ storeName: "One Star", whatsapp: "+573001234567" })
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it("usa valores por defecto si la configuración aún no existe", async () => {
    vi.mocked(findStoreSettingsReadOnly).mockResolvedValue(null)

    expect(await getPublicStoreInfo()).toEqual({ storeName: "One Star", whatsapp: null })
  })
})

describe("envío que se promete en la tienda", () => {
  it("con todo encendido promete el estándar, con envío gratis y su plazo", async () => {
    vi.mocked(findStoreSettingsReadOnly).mockResolvedValue(rawSettings as never)

    const promise = await getHomeDeliveryPromise()

    expect(promise.method).toBe("standard")
    expect(promise.freeThreshold).toBe(promise.rates.freeThreshold)
    expect(promise.delivery).toEqual({ min: rawSettings.deliveryMinDays ?? 3, max: rawSettings.deliveryMaxDays ?? 5 })
    expect(promise.shippingMethods).toEqual({ standard: true, express: true })
  })

  it("con el estándar apagado promete el express: sin envío gratis y con el plazo express", async () => {
    vi.mocked(findStoreSettingsReadOnly).mockResolvedValue({
      ...rawSettings,
      shippingStandardEnabled: false,
      expressDeliveryMinDays: 1,
      expressDeliveryMaxDays: 2,
    } as never)

    const promise = await getHomeDeliveryPromise()

    expect(promise.method).toBe("express")
    expect(promise.freeThreshold).toBeNull()
    expect(promise.delivery).toEqual({ min: 1, max: 2 })
  })

  it("la configuración pública de la tienda trae los interruptores de la misma fila", async () => {
    vi.mocked(findStoreSettingsReadOnly).mockResolvedValue({ ...rawSettings, shippingExpressEnabled: false } as never)

    const config = await getPublicStorefrontConfig()

    expect(config.shippingMethods).toEqual({ standard: true, express: false })
    expect(findStoreSettingsReadOnly).toHaveBeenCalledTimes(1)
  })
})

describe("credenciales de pauta en Meta", () => {
  const MARKETING_TOKEN = "EAAG-marketing-token-ads-read-4321"
  const MESSAGING_TOKEN = "EAAG-messaging-token-wa-events-8765"
  const configured = {
    ...rawSettings,
    metaAdAccountId: "987654321",
    metaMarketingToken: MARKETING_TOKEN,
    metaWhatsappDatasetId: "555000111222",
    metaWhatsappBusinessId: "444000999888",
    metaMessagingToken: MESSAGING_TOKEN,
  }

  describe("maskSecret", () => {
    it("muestra solo los últimos 4 caracteres", () => {
      expect(maskSecret(MARKETING_TOKEN)).toBe("••••4321")
    })

    it("no revela parte de un valor corto y devuelve null si no hay valor", () => {
      expect(maskSecret("abc12")).toBe("••••")
      expect(maskSecret(null)).toBeNull()
      expect(maskSecret("")).toBeNull()
    })
  })

  describe("getMetaAdsSettings", () => {
    it("nunca devuelve los tokens ni los ids de WhatsApp completos", async () => {
      mockFind.mockResolvedValue(configured)

      const dto = await getMetaAdsSettings()

      expect(dto).toEqual({
        adAccountId: "987654321",
        marketingTokenMasked: "••••4321",
        marketingReady: true,
        whatsappDatasetIdMasked: "••••1222",
        whatsappBusinessIdMasked: "••••9888",
        messagingTokenMasked: "••••8765",
        messagingReady: true,
      })
      const serialized = JSON.stringify(dto)
      expect(serialized).not.toContain(MARKETING_TOKEN)
      expect(serialized).not.toContain(MESSAGING_TOKEN)
      expect(serialized).not.toContain("555000111222")
    })

    it("sin credenciales todo queda en null y sin listo", async () => {
      const dto = await getMetaAdsSettings()

      expect(dto).toMatchObject({
        adAccountId: null,
        marketingTokenMasked: null,
        marketingReady: false,
        messagingReady: false,
      })
    })
  })

  describe("getMetaMarketingCredentials", () => {
    it("entrega id sin act_ y token cuando están los dos", async () => {
      mockFind.mockResolvedValue({ ...configured, metaAdAccountId: "act_987654321" })

      await expect(getMetaMarketingCredentials()).resolves.toEqual({
        adAccountId: "987654321",
        accessToken: MARKETING_TOKEN,
      })
    })

    it("devuelve null si falta el id, el token o el id no es numérico", async () => {
      mockFind.mockResolvedValueOnce({ ...configured, metaAdAccountId: null })
      await expect(getMetaMarketingCredentials()).resolves.toBeNull()

      mockFind.mockResolvedValueOnce({ ...configured, metaMarketingToken: null })
      await expect(getMetaMarketingCredentials()).resolves.toBeNull()

      mockFind.mockResolvedValueOnce({ ...configured, metaAdAccountId: "act_98/../me" })
      await expect(getMetaMarketingCredentials()).resolves.toBeNull()
    })
  })

  describe("updateMetaMarketingSettings", () => {
    it("guarda id y token nuevos", async () => {
      await updateMetaMarketingSettings({
        adAccountId: "987654321",
        accessToken: MARKETING_TOKEN,
        clearAccessToken: false,
      })

      expect(mockUpdate).toHaveBeenCalledWith({
        metaAdAccountId: "987654321",
        metaMarketingToken: MARKETING_TOKEN,
      })
    })

    it("un token vacío conserva el guardado", async () => {
      await updateMetaMarketingSettings({
        adAccountId: "987654321",
        accessToken: null,
        clearAccessToken: false,
      })

      expect(mockUpdate).toHaveBeenCalledWith({ metaAdAccountId: "987654321" })
    })

    it("borrar el token gana sobre uno nuevo", async () => {
      await updateMetaMarketingSettings({
        adAccountId: null,
        accessToken: MARKETING_TOKEN,
        clearAccessToken: true,
      })

      expect(mockUpdate).toHaveBeenCalledWith({ metaAdAccountId: null, metaMarketingToken: null })
    })
  })

  describe("updateMetaMessagingSettings", () => {
    it("solo cambia los campos que llegan con valor", async () => {
      await updateMetaMessagingSettings({
        datasetId: "555000111222",
        whatsappBusinessId: null,
        accessToken: null,
        clear: false,
      })

      expect(mockUpdate).toHaveBeenCalledWith({ metaWhatsappDatasetId: "555000111222" })
    })

    it("guarda los tres a la vez", async () => {
      await updateMetaMessagingSettings({
        datasetId: "555000111222",
        whatsappBusinessId: "444000999888",
        accessToken: MESSAGING_TOKEN,
        clear: false,
      })

      expect(mockUpdate).toHaveBeenCalledWith({
        metaWhatsappDatasetId: "555000111222",
        metaWhatsappBusinessId: "444000999888",
        metaMessagingToken: MESSAGING_TOKEN,
      })
    })

    it("borrar quita las tres credenciales", async () => {
      await updateMetaMessagingSettings({
        datasetId: "555000111222",
        whatsappBusinessId: null,
        accessToken: null,
        clear: true,
      })

      expect(mockUpdate).toHaveBeenCalledWith({
        metaWhatsappDatasetId: null,
        metaWhatsappBusinessId: null,
        metaMessagingToken: null,
      })
    })
  })
})
