import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const mocks = vi.hoisted(() => ({
  getPaymentGatewaySwitchesRecord: vi.fn(),
  updateStoreSettingsRecord: vi.fn(),
  isMercadoPagoAvailable: vi.fn(),
  getAddiCredentials: vi.fn(),
}))

vi.mock("@/server/repositories/store-settings.repository", () => ({
  getPaymentGatewaySwitchesRecord: mocks.getPaymentGatewaySwitchesRecord,
  updateStoreSettingsRecord: mocks.updateStoreSettingsRecord,
}))
vi.mock("@/server/services/mercadopago-payment.service", () => ({
  isMercadoPagoAvailable: mocks.isMercadoPagoAvailable,
}))
vi.mock("@/server/services/addi-payment.service", () => ({
  getAddiCredentials: mocks.getAddiCredentials,
}))

import {
  getCheckoutPaymentOptions,
  getPaymentGatewaysForAdmin,
  getPaymentGatewaySwitches,
  isPaymentGatewayEnabled,
  PaymentGatewaysError,
  updatePaymentGatewaySwitches,
} from "../payment-gateways.service"

const allOn = { paymentEpaycoEnabled: true, paymentMercadoPagoEnabled: true, paymentAddiEnabled: true }

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv("NEXT_PUBLIC_EPAYCO_PUBLIC_KEY", "pk_test")
  mocks.getPaymentGatewaySwitchesRecord.mockResolvedValue(allOn)
  mocks.isMercadoPagoAvailable.mockReturnValue(true)
  mocks.getAddiCredentials.mockReturnValue({ clientId: "x" })
  mocks.updateStoreSettingsRecord.mockImplementation(async (patch) => ({ ...allOn, ...patch }))
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("lectura de interruptores", () => {
  it("traduce las columnas a epayco / mercadopago / addi", async () => {
    mocks.getPaymentGatewaySwitchesRecord.mockResolvedValue({ ...allOn, paymentEpaycoEnabled: false })
    expect(await getPaymentGatewaySwitches()).toEqual({ epayco: false, mercadopago: true, addi: true })
    expect(await isPaymentGatewayEnabled("epayco")).toBe(false)
    expect(await isPaymentGatewayEnabled("mercadopago")).toBe(true)
  })
})

describe("getCheckoutPaymentOptions", () => {
  it("solo Mercado Pago: ePayco y Addi apagados no se ofrecen", async () => {
    mocks.getPaymentGatewaySwitchesRecord.mockResolvedValue({
      paymentEpaycoEnabled: false,
      paymentMercadoPagoEnabled: true,
      paymentAddiEnabled: false,
    })
    expect(await getCheckoutPaymentOptions()).toEqual({ epayco: false, mercadopago: true, addi: false })
  })

  it("Mercado Pago encendido pero sin credenciales no se ofrece", async () => {
    mocks.isMercadoPagoAvailable.mockReturnValue(false)
    expect((await getCheckoutPaymentOptions()).mercadopago).toBe(false)
  })
})

describe("getPaymentGatewaysForAdmin", () => {
  it("muestra cada pasarela con su estado y si tiene credenciales", async () => {
    vi.stubEnv("NEXT_PUBLIC_EPAYCO_PUBLIC_KEY", "")
    mocks.getAddiCredentials.mockReturnValue(null)
    expect(await getPaymentGatewaysForAdmin()).toEqual([
      { key: "epayco", label: "ePayco", enabled: true, configured: false },
      { key: "mercadopago", label: "Mercado Pago", enabled: true, configured: true },
      { key: "addi", label: "Addi", enabled: true, configured: false },
    ])
  })
})

describe("updatePaymentGatewaySwitches", () => {
  it("guarda dejar solo Mercado Pago", async () => {
    const result = await updatePaymentGatewaySwitches({ epayco: false, mercadopago: true, addi: false })
    expect(mocks.updateStoreSettingsRecord).toHaveBeenCalledWith({
      paymentEpaycoEnabled: false,
      paymentMercadoPagoEnabled: true,
      paymentAddiEnabled: false,
    })
    expect(result).toEqual({ epayco: false, mercadopago: true, addi: false })
  })

  it("no deja apagar todas", async () => {
    await expect(updatePaymentGatewaySwitches({ epayco: false, mercadopago: false, addi: false })).rejects.toBeInstanceOf(
      PaymentGatewaysError
    )
    expect(mocks.updateStoreSettingsRecord).not.toHaveBeenCalled()
  })

  it("no deja como única encendida una pasarela sin credenciales", async () => {
    mocks.isMercadoPagoAvailable.mockReturnValue(false)
    await expect(updatePaymentGatewaySwitches({ epayco: false, mercadopago: true, addi: false })).rejects.toThrow(
      /al menos una pasarela/
    )
    expect(mocks.updateStoreSettingsRecord).not.toHaveBeenCalled()
  })
})
