import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const mocks = vi.hoisted(() => ({
  getShippingMethodSwitchesRecord: vi.fn(),
  updateStoreSettingsRecord: vi.fn(),
}))

vi.mock("@/server/repositories/store-settings.repository", () => ({
  getShippingMethodSwitchesRecord: mocks.getShippingMethodSwitchesRecord,
  updateStoreSettingsRecord: mocks.updateStoreSettingsRecord,
}))

import {
  assertShippingMethodAvailable,
  getShippingMethodsForAdmin,
  getShippingMethodSwitches,
  getShippingMethodSwitchesOrDefault,
  shippingMethodSwitchesFromRecord,
  ShippingMethodsError,
  ShippingMethodUnavailableError,
  updateShippingMethodSwitches,
} from "../shipping-methods.service"

const bothOn = { shippingStandardEnabled: true, shippingExpressEnabled: true }
const expressOff = { shippingStandardEnabled: true, shippingExpressEnabled: false }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getShippingMethodSwitchesRecord.mockResolvedValue(bothOn)
  mocks.updateStoreSettingsRecord.mockImplementation(async (patch) => ({ ...bothOn, ...patch }))
})

describe("lectura de interruptores", () => {
  it("traduce las columnas a standard / express", async () => {
    mocks.getShippingMethodSwitchesRecord.mockResolvedValue(expressOff)
    expect(await getShippingMethodSwitches()).toEqual({ standard: true, express: false })
  })

  it("si la base no responde, la tienda ofrece los dos envíos como antes", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.getShippingMethodSwitchesRecord.mockRejectedValue(new Error("db caída"))

    expect(await getShippingMethodSwitchesOrDefault()).toEqual({ standard: true, express: true })
    error.mockRestore()
  })

  it("sin fila los dos quedan encendidos, y los dos apagados en la base no bloquean el checkout", () => {
    expect(shippingMethodSwitchesFromRecord(null)).toEqual({ standard: true, express: true })
    expect(shippingMethodSwitchesFromRecord({ shippingStandardEnabled: false, shippingExpressEnabled: false })).toEqual({
      standard: true,
      express: true,
    })
  })

  it("arma la lista del admin con nombre y estado de cada envío", async () => {
    mocks.getShippingMethodSwitchesRecord.mockResolvedValue(expressOff)
    expect(await getShippingMethodsForAdmin()).toEqual([
      { key: "standard", label: "Envío estándar", enabled: true },
      { key: "express", label: "Envío express", enabled: false },
    ])
  })
})

describe("updateShippingMethodSwitches", () => {
  it("apaga el express y deja el estándar", async () => {
    const result = await updateShippingMethodSwitches({ standard: true, express: false })

    expect(mocks.updateStoreSettingsRecord).toHaveBeenCalledWith({
      shippingStandardEnabled: true,
      shippingExpressEnabled: false,
    })
    expect(result).toEqual({ standard: true, express: false })
  })

  it("no deja apagar los dos envíos a domicilio", async () => {
    await expect(updateShippingMethodSwitches({ standard: false, express: false })).rejects.toBeInstanceOf(
      ShippingMethodsError
    )
    expect(mocks.updateStoreSettingsRecord).not.toHaveBeenCalled()
  })
})

describe("assertShippingMethodAvailable", () => {
  it("rechaza un pedido express cuando el express está apagado, con un mensaje para el comprador", async () => {
    mocks.getShippingMethodSwitchesRecord.mockResolvedValue(expressOff)

    await expect(assertShippingMethodAvailable("express")).rejects.toBeInstanceOf(ShippingMethodUnavailableError)
    await expect(assertShippingMethodAvailable("express")).rejects.toThrow(
      "El envío express no está disponible en este momento. Elige otra forma de envío."
    )
  })

  it("deja pasar el estándar si está encendido", async () => {
    mocks.getShippingMethodSwitchesRecord.mockResolvedValue(expressOff)
    await expect(assertShippingMethodAvailable("standard")).resolves.toBeUndefined()
  })

  it("recoger en tienda y los pedidos solo digitales no dependen de los interruptores", async () => {
    mocks.getShippingMethodSwitchesRecord.mockResolvedValue({ shippingStandardEnabled: false, shippingExpressEnabled: false })

    await expect(assertShippingMethodAvailable("pickup")).resolves.toBeUndefined()
    await expect(assertShippingMethodAvailable("express", { digitalOnly: true })).resolves.toBeUndefined()
    expect(mocks.getShippingMethodSwitchesRecord).not.toHaveBeenCalled()
  })
})
