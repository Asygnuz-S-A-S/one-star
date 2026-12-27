import { beforeEach, describe, expect, it, vi } from "vitest"
import type { NextRequest } from "next/server"

vi.mock("server-only", () => ({}))

const requireAdmin = vi.hoisted(() => vi.fn())
vi.mock("@/server/auth/require-admin", () => ({ requireAdmin }))

const consumePublicRateLimit = vi.hoisted(() => vi.fn())
vi.mock("@/server/services/public-rate-limit.service", () => ({ consumePublicRateLimit }))

const service = vi.hoisted(() => {
  class PhotoZipBusyError extends Error {}
  return { PhotoZipBusyError, createProductPhotosZip: vi.fn() }
})
vi.mock("@/server/services/product-photo-download.service", () => service)

import { GET, HEAD } from "../route"

const { createProductPhotosZip, PhotoZipBusyError } = service

const requestSignal = new AbortController().signal

function request(query = "") {
  const url = new URL(`https://tienda.test/admin/productos/fotos${query}`)
  return { nextUrl: url, headers: new Headers({ "x-real-ip": "10.0.0.1" }), signal: requestSignal } as unknown as NextRequest
}

beforeEach(() => {
  vi.clearAllMocks()
  requireAdmin.mockResolvedValue({ user: { id: "u1" } })
  consumePublicRateLimit.mockResolvedValue({ allowed: true })
})

describe("GET /admin/productos/fotos", () => {
  it("exige permiso de inventario y entrega el ZIP de una marca sin caché", async () => {
    createProductPhotosZip.mockResolvedValue({
      fileName: "fotos-one-star-new-balance-2026-12-18.zip",
      photos: 83,
      stream: new Response("zip").body,
    })

    const res = await GET(request("?marca=brand-nb"))

    expect(requireAdmin).toHaveBeenCalledWith("inventory")
    expect(createProductPhotosZip).toHaveBeenCalledWith({ brandId: "brand-nb", signal: requestSignal })
    expect(res.status).toBe(200)
    expect(res.headers.get("Content-Type")).toBe("application/zip")
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="fotos-one-star-new-balance-2026-12-18.zip"'
    )
    expect(res.headers.get("Cache-Control")).toBe("no-store")
    expect(await res.text()).toBe("zip")
  })

  it("sin marca (o con ?marca= vacío) descarga todas las marcas", async () => {
    createProductPhotosZip.mockResolvedValue({ fileName: "f.zip", photos: 1, stream: new Response("zip").body })

    await GET(request())
    await GET(request("?marca="))

    expect(createProductPhotosZip).toHaveBeenNthCalledWith(1, { brandId: undefined, signal: requestSignal })
    expect(createProductPhotosZip).toHaveBeenNthCalledWith(2, { brandId: undefined, signal: requestSignal })
  })

  it("quien no tiene sesión de admin o permiso de inventario recibe 401 y no se arma nada", async () => {
    requireAdmin.mockRejectedValue(new Error("No autorizado."))

    const res = await GET(request("?marca=brand-nb"))

    expect(res.status).toBe(401)
    expect(consumePublicRateLimit).not.toHaveBeenCalled()
    expect(createProductPhotosZip).not.toHaveBeenCalled()
  })

  it("una marca con caracteres no válidos recibe 400", async () => {
    const res = await GET(request("?marca=../../etc"))

    expect(res.status).toBe(400)
    expect(createProductPhotosZip).not.toHaveBeenCalled()
  })

  it("cuenta las descargas por persona y, al pasar el tope por hora, corta el ZIP ya armado y responde 429", async () => {
    const cancel = vi.fn(async () => {})
    createProductPhotosZip.mockResolvedValue({ fileName: "f.zip", photos: 1, stream: { cancel } })
    consumePublicRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 1200 })

    const res = await GET(request())

    expect(consumePublicRateLimit).toHaveBeenCalledWith(
      "admin-photo-zip",
      expect.any(Headers),
      expect.objectContaining({ max: 20, windowMs: 3_600_000, subject: "u1" })
    )
    expect(res.status).toBe(429)
    expect(res.headers.get("Retry-After")).toBe("1200")
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it("si el limitador falla, no bloquea la descarga", async () => {
    consumePublicRateLimit.mockRejectedValue(new Error("db caída"))
    createProductPhotosZip.mockResolvedValue({ fileName: "f.zip", photos: 1, stream: new Response("zip").body })

    const res = await GET(request())

    expect(res.status).toBe(200)
  })

  it("si ya hay demasiados ZIP armándose responde 429", async () => {
    createProductPhotosZip.mockRejectedValue(new PhotoZipBusyError("Ya hay otras descargas de fotos en curso."))

    const res = await GET(request())

    expect(res.status).toBe(429)
    expect(res.headers.get("Retry-After")).toBe("60")
    expect(await res.text()).toContain("otras descargas")
    expect(consumePublicRateLimit).not.toHaveBeenCalled()
  })

  it("si no hay fotos publicadas que descargar responde 404", async () => {
    createProductPhotosZip.mockResolvedValue(null)

    const res = await GET(request("?marca=brand-sin-fotos"))

    expect(res.status).toBe(404)
    expect(consumePublicRateLimit).not.toHaveBeenCalled()
  })
})

describe("HEAD /admin/productos/fotos", () => {
  it("no está permitido y no arma ningún ZIP", async () => {
    const res = HEAD()

    expect(res.status).toBe(405)
    expect(res.headers.get("Allow")).toBe("GET")
    expect(requireAdmin).not.toHaveBeenCalled()
    expect(createProductPhotosZip).not.toHaveBeenCalled()
  })
})
