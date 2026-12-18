import { beforeEach, describe, expect, it, vi } from "vitest"
import type { NextRequest } from "next/server"

vi.mock("server-only", () => ({}))

const requireAdmin = vi.hoisted(() => vi.fn())
vi.mock("@/server/auth/require-admin", () => ({ requireAdmin }))

const createProductPhotosZip = vi.hoisted(() => vi.fn())
vi.mock("@/server/services/product-photo-download.service", () => ({ createProductPhotosZip }))

import { GET } from "../route"

function request(query = "") {
  return { nextUrl: new URL(`https://tienda.test/admin/productos/fotos${query}`) } as NextRequest
}

beforeEach(() => vi.clearAllMocks())

describe("GET /admin/productos/fotos", () => {
  it("exige permiso de inventario y entrega el ZIP de una marca sin caché", async () => {
    requireAdmin.mockResolvedValue({ id: "a1" })
    createProductPhotosZip.mockResolvedValue({
      fileName: "fotos-one-star-new-balance-2026-12-18.zip",
      photos: 83,
      stream: new Response("zip").body,
    })

    const res = await GET(request("?marca=brand-nb"))

    expect(requireAdmin).toHaveBeenCalledWith("inventory")
    expect(createProductPhotosZip).toHaveBeenCalledWith("brand-nb")
    expect(res.status).toBe(200)
    expect(res.headers.get("Content-Type")).toBe("application/zip")
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="fotos-one-star-new-balance-2026-12-18.zip"'
    )
    expect(res.headers.get("Cache-Control")).toBe("no-store")
    expect(await res.text()).toBe("zip")
  })

  it("sin marca (o con ?marca= vacío) descarga todas las marcas", async () => {
    requireAdmin.mockResolvedValue({ id: "a1" })
    createProductPhotosZip.mockResolvedValue({ fileName: "f.zip", photos: 1, stream: new Response("zip").body })

    await GET(request())
    await GET(request("?marca="))

    expect(createProductPhotosZip).toHaveBeenNthCalledWith(1, undefined)
    expect(createProductPhotosZip).toHaveBeenNthCalledWith(2, undefined)
  })

  it("quien no tiene sesión de admin o permiso de inventario recibe 401 y no se arma nada", async () => {
    requireAdmin.mockRejectedValue(new Error("No autorizado."))

    const res = await GET(request("?marca=brand-nb"))

    expect(res.status).toBe(401)
    expect(createProductPhotosZip).not.toHaveBeenCalled()
  })

  it("una marca con caracteres no válidos recibe 400", async () => {
    requireAdmin.mockResolvedValue({ id: "a1" })

    const res = await GET(request("?marca=../../etc"))

    expect(res.status).toBe(400)
    expect(createProductPhotosZip).not.toHaveBeenCalled()
  })

  it("si no hay fotos publicadas que descargar responde 404", async () => {
    requireAdmin.mockResolvedValue({ id: "a1" })
    createProductPhotosZip.mockResolvedValue(null)

    const res = await GET(request("?marca=brand-sin-fotos"))

    expect(res.status).toBe(404)
  })
})
