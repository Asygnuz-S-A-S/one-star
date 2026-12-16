import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const mocks = vi.hoisted(() => {
  class UnauthorizedError extends Error {}
  class PaymentGatewaysError extends Error {}
  return {
    UnauthorizedError,
    PaymentGatewaysError,
    requireSuperAdmin: vi.fn(),
    updatePaymentGatewaySwitches: vi.fn(),
    getCheckoutPaymentOptions: vi.fn(),
    revalidatePath: vi.fn(),
  }
})

vi.mock("@/server/auth/require-admin", () => ({
  UnauthorizedError: mocks.UnauthorizedError,
  requireSuperAdmin: mocks.requireSuperAdmin,
}))

vi.mock("@/server/services/payment-gateways.service", () => ({
  PaymentGatewaysError: mocks.PaymentGatewaysError,
  updatePaymentGatewaySwitches: mocks.updatePaymentGatewaySwitches,
  getCheckoutPaymentOptions: mocks.getCheckoutPaymentOptions,
}))

vi.mock("next/cache", () => ({
  revalidatePath: mocks.revalidatePath,
}))

import { updatePaymentGatewaysAction } from "../payment-gateways.actions"

function soloMercadoPago() {
  const formData = new FormData()
  formData.set("mercadopago", "on")
  return formData
}

describe("updatePaymentGatewaysAction", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("un Operador (de ventas o de inventario) no puede cambiar las pasarelas llamando la acción directo", async () => {
    mocks.requireSuperAdmin.mockRejectedValue(new mocks.UnauthorizedError("Esta acción requiere el rol Super Admin."))

    const result = await updatePaymentGatewaysAction(soloMercadoPago())

    expect(mocks.updatePaymentGatewaySwitches).not.toHaveBeenCalled()
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
    expect(result).toEqual({ success: false, error: "Esta acción requiere el rol Super Admin." })
  })

  it("sin sesión de admin tampoco guarda", async () => {
    mocks.requireSuperAdmin.mockRejectedValue(new mocks.UnauthorizedError("No autorizado."))

    const result = await updatePaymentGatewaysAction(soloMercadoPago())

    expect(mocks.updatePaymentGatewaySwitches).not.toHaveBeenCalled()
    expect(result.success).toBe(false)
  })

  it("el Super Admin deja solo Mercado Pago: las casillas sin marcar cuentan como apagadas", async () => {
    mocks.requireSuperAdmin.mockResolvedValue({ user: { id: "super-admin" } })
    mocks.updatePaymentGatewaySwitches.mockResolvedValue({ epayco: false, mercadopago: true, addi: false })

    const result = await updatePaymentGatewaysAction(soloMercadoPago())

    expect(mocks.updatePaymentGatewaySwitches).toHaveBeenCalledWith({ epayco: false, mercadopago: true, addi: false })
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/configuracion")
    expect(result).toEqual({ success: true })
  })

  it("devuelve el aviso del servicio cuando no queda ninguna pasarela que pueda cobrar", async () => {
    mocks.requireSuperAdmin.mockResolvedValue({ user: { id: "super-admin" } })
    mocks.updatePaymentGatewaySwitches.mockRejectedValue(
      new mocks.PaymentGatewaysError("Deja encendida al menos una pasarela que tenga sus credenciales cargadas; si no, nadie podría pagar.")
    )

    const result = await updatePaymentGatewaysAction(new FormData())

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/al menos una pasarela/)
  })
})
