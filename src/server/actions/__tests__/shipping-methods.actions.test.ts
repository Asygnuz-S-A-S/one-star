import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const mocks = vi.hoisted(() => {
  class UnauthorizedError extends Error {}
  class ShippingMethodsError extends Error {}
  return {
    UnauthorizedError,
    ShippingMethodsError,
    requireSuperAdmin: vi.fn(),
    updateShippingMethodSwitches: vi.fn(),
    getShippingMethodSwitchesOrDefault: vi.fn(),
    revalidatePath: vi.fn(),
  }
})

vi.mock("@/server/auth/require-admin", () => ({
  UnauthorizedError: mocks.UnauthorizedError,
  requireSuperAdmin: mocks.requireSuperAdmin,
}))

vi.mock("@/server/services/shipping-methods.service", () => ({
  ShippingMethodsError: mocks.ShippingMethodsError,
  updateShippingMethodSwitches: mocks.updateShippingMethodSwitches,
  getShippingMethodSwitchesOrDefault: mocks.getShippingMethodSwitchesOrDefault,
}))

vi.mock("next/cache", () => ({
  revalidatePath: mocks.revalidatePath,
}))

import { getCheckoutShippingMethodsAction, updateShippingMethodsAction } from "../shipping-methods.actions"

function soloEstandar() {
  const formData = new FormData()
  formData.set("standard", "on")
  return formData
}

describe("updateShippingMethodsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("un Operador (de ventas o de inventario) no puede cambiar los envíos llamando la acción directo", async () => {
    mocks.requireSuperAdmin.mockRejectedValue(new mocks.UnauthorizedError("Esta acción requiere el rol Super Admin."))

    const result = await updateShippingMethodsAction(soloEstandar())

    expect(mocks.updateShippingMethodSwitches).not.toHaveBeenCalled()
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
    expect(result).toEqual({ success: false, error: "Esta acción requiere el rol Super Admin." })
  })

  it("sin sesión de admin tampoco guarda", async () => {
    mocks.requireSuperAdmin.mockRejectedValue(new mocks.UnauthorizedError("No autorizado."))

    const result = await updateShippingMethodsAction(soloEstandar())

    expect(mocks.updateShippingMethodSwitches).not.toHaveBeenCalled()
    expect(result.success).toBe(false)
  })

  it("el Super Admin apaga el express: la casilla sin marcar cuenta como apagada y se refresca la tienda", async () => {
    mocks.requireSuperAdmin.mockResolvedValue({ user: { id: "super-admin" } })
    mocks.updateShippingMethodSwitches.mockResolvedValue({ standard: true, express: false })

    const result = await updateShippingMethodsAction(soloEstandar())

    expect(mocks.updateShippingMethodSwitches).toHaveBeenCalledWith({ standard: true, express: false })
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/configuracion")
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/", "layout")
    expect(result).toEqual({ success: true })
  })

  it("devuelve el aviso del servicio cuando se intentan apagar los dos", async () => {
    mocks.requireSuperAdmin.mockResolvedValue({ user: { id: "super-admin" } })
    mocks.updateShippingMethodSwitches.mockRejectedValue(
      new mocks.ShippingMethodsError("Deja encendido al menos un envío a domicilio (estándar o express); si no, nadie podría recibir su pedido.")
    )

    const result = await updateShippingMethodsAction(new FormData())

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/al menos un envío/)
  })

  it("un error inesperado no se muestra tal cual", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.requireSuperAdmin.mockResolvedValue({ user: { id: "super-admin" } })
    mocks.updateShippingMethodSwitches.mockRejectedValue(new Error("detalle interno de la base"))

    const result = await updateShippingMethodsAction(soloEstandar())

    expect(result).toEqual({ success: false, error: "No se pudieron guardar los envíos" })
    error.mockRestore()
  })
})

describe("getCheckoutShippingMethodsAction", () => {
  it("devuelve los envíos encendidos sin pedir sesión de admin (solo lectura para el checkout)", async () => {
    vi.clearAllMocks()
    mocks.getShippingMethodSwitchesOrDefault.mockResolvedValue({ standard: true, express: false })

    expect(await getCheckoutShippingMethodsAction()).toEqual({ standard: true, express: false })
    expect(mocks.requireSuperAdmin).not.toHaveBeenCalled()
  })
})
