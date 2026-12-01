import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const requireAdmin = vi.hoisted(() => vi.fn())
vi.mock("@/server/auth/require-admin", () => ({ requireAdmin }))

const exportCatalogWorkbook = vi.hoisted(() => vi.fn(async () => Buffer.from("xlsx")))
vi.mock("@/server/services/catalog-export.service", () => ({ exportCatalogWorkbook }))

import { GET } from "../route"

beforeEach(() => vi.clearAllMocks())

describe("GET /admin/productos/exportar", () => {
  it("exige permiso de inventario y entrega el Excel sin caché", async () => {
    requireAdmin.mockResolvedValue({ id: "a1", role: "INVENTORY_OPERATOR" })
    const res = await GET()
    expect(requireAdmin).toHaveBeenCalledWith("inventory")
    expect(res.status).toBe(200)
    expect(res.headers.get("Content-Type")).toContain("spreadsheetml")
    expect(res.headers.get("Content-Disposition")).toMatch(/attachment; filename="catalogo-one-star-\d{4}-\d{2}-\d{2}\.xlsx"/)
    expect(res.headers.get("Cache-Control")).toBe("no-store")
  })

  it("un Operador de Ventas (o alguien sin sesión) que llama la URL directo recibe 401 y no se exporta nada", async () => {
    requireAdmin.mockRejectedValue(new Error("No autorizado."))
    const res = await GET()
    expect(res.status).toBe(401)
    expect(exportCatalogWorkbook).not.toHaveBeenCalled()
  })
})
