import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const mocks = vi.hoisted(() => ({ syncStockFromFile: vi.fn(), revalidatePath: vi.fn() }))

vi.mock("@/server/services/stock-sync.service", () => ({
  syncStockFromFile: mocks.syncStockFromFile,
}))
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }))

import { POST } from "./route"

const URL = "http://localhost/api/integrations/stock-sync"

function post(body: unknown, token: string | null = "secreto-largo") {
  return POST(
    new Request(URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  )
}

const applied = {
  ok: true,
  dryRun: false,
  updated: 2,
  unchanged: 5,
  notFoundCount: 1,
}

describe("POST /api/integrations/stock-sync", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.unstubAllEnvs()
    vi.stubEnv("STOCK_SYNC_SECRET", "secreto-largo")
    vi.spyOn(console, "info").mockImplementation(() => {})
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.syncStockFromFile.mockResolvedValue(applied)
  })

  it("falla cerrado si no hay secreto configurado", async () => {
    vi.stubEnv("STOCK_SYNC_SECRET", "")
    const response = await post({ items: [{ sku: "A_38", stock: 1 }] })
    expect(response.status).toBe(503)
    expect(mocks.syncStockFromFile).not.toHaveBeenCalled()
  })

  it("rechaza sin cabecera o con un secreto equivocado", async () => {
    expect((await post({ items: [{ sku: "A_38", stock: 1 }] }, null)).status).toBe(401)
    expect((await post({ items: [{ sku: "A_38", stock: 1 }] }, "otro")).status).toBe(401)
    expect(mocks.syncStockFromFile).not.toHaveBeenCalled()
  })

  it("rechaza un cuerpo que no es JSON", async () => {
    const response = await post("{no es json")
    expect(response.status).toBe(400)
    expect(mocks.syncStockFromFile).not.toHaveBeenCalled()
  })

  it("rechaza datos inválidos", async () => {
    expect((await post({ items: [] })).status).toBe(400)
    expect((await post({ items: [{ sku: "", stock: 1 }] })).status).toBe(400)
    expect((await post({ items: [{ sku: "A_38", stock: "3" }] })).status).toBe(400)
    expect((await post({ items: [{ sku: "A_38", stock: 1 }], generatedAt: "ayer" })).status).toBe(400)
    expect((await post({ items: [{ sku: "A_38", stock: 1 }], mirrorStores: "si" })).status).toBe(400)
    expect(mocks.syncStockFromFile).not.toHaveBeenCalled()
  })

  it("aplica el archivo y refresca el catálogo cuando hubo cambios", async () => {
    const response = await post({
      items: [{ sku: " A_38 ", stock: 4 }],
      generatedAt: "2026-12-16T10:00:00-05:00",
      source: "mekano-drive",
    })

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({ ok: true, updated: 2 })
    expect(mocks.syncStockFromFile).toHaveBeenCalledWith({
      items: [{ sku: "A_38", stock: 4 }],
      generatedAt: "2026-12-16T10:00:00-05:00",
      source: "mekano-drive",
    })
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/productos")
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/productos")
  })

  it("no refresca nada en simulación ni cuando nada cambió", async () => {
    mocks.syncStockFromFile.mockResolvedValue({ ...applied, dryRun: true })
    await post({ items: [{ sku: "A_38", stock: 4 }], dryRun: true })
    mocks.syncStockFromFile.mockResolvedValue({ ...applied, updated: 0 })
    await post({ items: [{ sku: "A_38", stock: 4 }] })
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })

  it("devuelve 409 con el motivo cuando el servicio bloquea el archivo", async () => {
    mocks.syncStockFromFile.mockResolvedValue({ ok: false, reason: "stale", message: "Archivo viejo" })
    const response = await post({ items: [{ sku: "A_38", stock: 4 }] })
    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toMatchObject({ ok: false, reason: "stale" })
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })

  it("responde 500 sin filtrar el error si el servicio falla", async () => {
    mocks.syncStockFromFile.mockRejectedValue(new Error("detalle interno de la base"))
    const response = await post({ items: [{ sku: "A_38", stock: 4 }] })
    expect(response.status).toBe(500)
    const body = await response.json()
    expect(JSON.stringify(body)).not.toContain("detalle interno")
  })
})
