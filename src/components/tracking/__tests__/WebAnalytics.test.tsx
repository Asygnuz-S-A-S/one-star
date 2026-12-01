import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { consentReplayFor, hasFbclid, isAdminPath, sendHit } from "../WebAnalytics"

describe("WebAnalytics tracking logic", () => {
  let mockSendBeacon: ReturnType<typeof vi.fn>
  let mockFetch: ReturnType<typeof vi.fn>

  beforeEach(() => {
    mockSendBeacon = vi.fn().mockReturnValue(true)
    mockFetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))

    vi.stubGlobal("navigator", {
      sendBeacon: mockSendBeacon,
    })
    vi.stubGlobal("fetch", mockFetch)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe("isAdminPath", () => {
    it("reconoce /admin y subrutas como administrativas", () => {
      expect(isAdminPath("/admin")).toBe(true)
      expect(isAdminPath("/admin/pedidos")).toBe(true)
      expect(isAdminPath("/admin/inventario/nuevo")).toBe(true)
    })

    it("no confunde rutas de la tienda pública con admin", () => {
      expect(isAdminPath("/")).toBe(false)
      expect(isAdminPath("/productos")).toBe(false)
      expect(isAdminPath("/hombre")).toBe(false)
      expect(isAdminPath("/checkout")).toBe(false)
      expect(isAdminPath("/administrador")).toBe(false)
    })
  })

  describe("sendHit", () => {
    it("entrega el hit vía navigator.sendBeacon con un Blob application/json", async () => {
      sendHit("/productos", "talla=40", "https://google.com")

      expect(mockSendBeacon).toHaveBeenCalledTimes(1)
      const [endpoint, blob] = mockSendBeacon.mock.calls[0]
      expect(endpoint).toBe("/api/track")
      expect(blob).toBeInstanceOf(Blob)

      const text = await (blob as Blob).text()
      const payload = JSON.parse(text)
      expect(payload).toEqual({
        path: "/productos",
        query: "talla=40",
        referrer: "https://google.com",
      })
    })

    it("pasa null en referrer si viene vacío", async () => {
      sendHit("/hombre", "", "")

      const [, blob] = mockSendBeacon.mock.calls[0]
      const text = await (blob as Blob).text()
      const payload = JSON.parse(text)
      expect(payload.referrer).toBeNull()
    })

    it("hace fallback a fetch con keepalive si sendBeacon falla", () => {
      mockSendBeacon.mockReturnValue(false)

      sendHit("/productos/tenis", "", "")

      expect(mockSendBeacon).toHaveBeenCalled()
      expect(mockFetch).toHaveBeenCalledWith(
        "/api/track",
        expect.objectContaining({
          method: "POST",
          keepalive: true,
          headers: { "Content-Type": "application/json" },
        }),
      )
    })

    it("hace fallback a fetch si navigator.sendBeacon no existe en el navegador", () => {
      vi.stubGlobal("navigator", {}) // sin sendBeacon

      sendHit("/buscar", "q=nike", "")

      expect(mockFetch).toHaveBeenCalledWith(
        "/api/track",
        expect.objectContaining({
          method: "POST",
          keepalive: true,
        }),
      )
    })

    it("no lanza excepciones si fetch rechaza", () => {
      vi.stubGlobal("navigator", {})
      mockFetch.mockRejectedValue(new Error("Network failure"))

      expect(() => {
        sendHit("/checkout", "", "")
      }).not.toThrow()
    })
  })
})

describe("WebAnalytics — reenvío del clic al decidir sobre cookies", () => {
  const pending = { path: "/hombre", query: "fbclid=IwAR2xYz_abc-123", clickedAt: 1_800_000_000_000 }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("detecta el fbclid en el query", () => {
    expect(hasFbclid("utm_source=meta&fbclid=abc")).toBe(true)
    expect(hasFbclid("utm_source=meta")).toBe(false)
  })

  it("al aceptar reenvía la URL de aterrizaje con la hora del clic", () => {
    expect(consentReplayFor("accepted", pending, "/productos/tenis")).toEqual({
      path: "/hombre",
      query: "fbclid=IwAR2xYz_abc-123",
      replay: { replay: "consent", clickedAt: 1_800_000_000_000 },
    })
  })

  it("al aceptar sin un clic pendiente no manda nada", () => {
    expect(consentReplayFor("accepted", null, "/hombre")).toBeNull()
  })

  it("al rechazar avisa desde la página actual, sin query, para que se borre", () => {
    expect(consentReplayFor("rejected", pending, "/carrito")).toEqual({
      path: "/carrito",
      query: "",
      replay: { replay: "consent" },
    })
  })

  it("ignora eventos que no son una decisión", () => {
    expect(consentReplayFor(undefined, pending, "/")).toBeNull()
    expect(consentReplayFor("talvez", pending, "/")).toBeNull()
  })

  it("el reenvío viaja marcado para que el servidor no cuente otra vista", async () => {
    const sendBeacon = vi.fn().mockReturnValue(true)
    vi.stubGlobal("navigator", { sendBeacon })

    sendHit("/hombre", "fbclid=IwAR2xYz_abc-123", "", { replay: "consent", clickedAt: 1_800_000_000_000 })

    const payload = JSON.parse(await (sendBeacon.mock.calls[0][1] as Blob).text())
    expect(payload).toEqual({
      path: "/hombre",
      query: "fbclid=IwAR2xYz_abc-123",
      referrer: null,
      replay: "consent",
      clickedAt: 1_800_000_000_000,
    })
  })
})
