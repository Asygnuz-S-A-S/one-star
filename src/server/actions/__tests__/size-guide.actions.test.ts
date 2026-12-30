import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))

const requireAdminMock = vi.fn()
vi.mock("@/server/auth/require-admin", () => ({
  requireAdmin: (...args: unknown[]) => requireAdminMock(...args),
}))

const service = vi.hoisted(() => ({ createSizeGuide: vi.fn(), updateSizeGuide: vi.fn(), deleteSizeGuide: vi.fn() }))
vi.mock("@/server/services/size-guide.service", () => service)

import { createSizeGuideAction, deleteSizeGuideAction, updateSizeGuideAction } from "../size-guide.actions"
import { revalidatePath } from "next/cache"

function form(values: Record<string, string>) {
  const fd = new FormData()
  for (const [k, v] of Object.entries(values)) fd.set(k, v)
  return fd
}

const valid = {
  name: "Guía de tallas Converse unisex",
  brandId: "",
  imageUrl: "https://res.cloudinary.com/demo/unisex.png",
  chartText: "",
  note: "",
  references: "A17198 A08263",
  isActive: "true",
}

beforeEach(() => {
  vi.clearAllMocks()
  requireAdminMock.mockResolvedValue({ user: { adminRole: "INVENTORY_OPERATOR" } })
})

describe("size-guide.actions", () => {
  it("crear exige el área de inventario, valida y revalida la tienda", async () => {
    await expect(createSizeGuideAction(form(valid))).resolves.toEqual({ success: true })
    expect(requireAdminMock).toHaveBeenCalledWith("inventory")
    expect(service.createSizeGuide.mock.calls[0][0]).toMatchObject({ references: ["A17198", "A08263"], isActive: true })
    expect(revalidatePath).toHaveBeenCalledWith("/admin/guias-tallas")
  })

  it("un Operador de Ventas (sin inventario) no puede crear, editar ni eliminar", async () => {
    requireAdminMock.mockRejectedValue(new Error("Tu rol no tiene permiso para esta acción."))
    for (const result of [
      await createSizeGuideAction(form(valid)),
      await updateSizeGuideAction("g1", form(valid)),
      await deleteSizeGuideAction("g1"),
    ]) {
      expect(result).toEqual({ success: false, error: "Tu rol no tiene permiso para esta acción." })
    }
    expect(service.createSizeGuide).not.toHaveBeenCalled()
    expect(service.updateSizeGuide).not.toHaveBeenCalled()
    expect(service.deleteSizeGuide).not.toHaveBeenCalled()
  })

  it("devuelve el error de validación sin llamar al servicio", async () => {
    const result = await createSizeGuideAction(form({ ...valid, references: "" }))
    expect(result.success).toBe(false)
    expect(result.error).toContain("referencia")
    const update = await updateSizeGuideAction("g1", form({ ...valid, name: "" }))
    expect(update.success).toBe(false)
    expect(service.createSizeGuide).not.toHaveBeenCalled()
    expect(service.updateSizeGuide).not.toHaveBeenCalled()
  })

  it("editar y eliminar pasan el id y devuelven el error del servicio", async () => {
    await expect(updateSizeGuideAction("g1", form({ ...valid, isActive: "false" }))).resolves.toEqual({ success: true })
    expect(service.updateSizeGuide.mock.calls[0][0]).toBe("g1")
    expect(service.updateSizeGuide.mock.calls[0][1].isActive).toBe(false)

    service.deleteSizeGuide.mockRejectedValueOnce(new Error("La guía no existe."))
    await expect(deleteSizeGuideAction("g9")).resolves.toEqual({ success: false, error: "La guía no existe." })
    await expect(deleteSizeGuideAction("g1")).resolves.toEqual({ success: true })
  })
})
