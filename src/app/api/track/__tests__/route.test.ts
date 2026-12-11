import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const mocks = vi.hoisted(() => {
  const cookieStore = {
    get: vi.fn(),
    set: vi.fn(),
  }
  return {
    cookieStore,
    cookies: vi.fn(async () => cookieStore),
    consumePublicRateLimit: vi.fn(),
    trackWebHit: vi.fn(),
    trackFunnelEvent: vi.fn(),
  }
})

vi.mock("next/headers", () => ({
  cookies: mocks.cookies,
}))

vi.mock("@/server/services/public-rate-limit.service", () => ({
  consumePublicRateLimit: mocks.consumePublicRateLimit,
}))

vi.mock("@/server/services/web-analytics.service", () => ({
  SESSION_COOKIE: "os_sid",
  VISITOR_COOKIE: "os_vid",
  trackWebHit: mocks.trackWebHit,
  trackFunnelEvent: mocks.trackFunnelEvent,
}))

import { POST } from "../route"

describe("POST /api/track", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.cookieStore.get.mockReturnValue(undefined)
    mocks.consumePublicRateLimit.mockResolvedValue({ allowed: true })
    mocks.trackWebHit.mockResolvedValue({
      eventId: "evt-123",
      classified: { type: "PAGE_VIEW" },
      cookiesToSet: [],
    })
  })

  it("responde 400 si el cuerpo no es JSON válido", async () => {
    const req = new Request("http://localhost/api/track", {
      method: "POST",
      body: "not-json",
    })

    const res = await POST(req)
    expect(res.status).toBe(400)
    expect(mocks.consumePublicRateLimit).not.toHaveBeenCalled()
  })

  it("responde 400 si el esquema del cuerpo es inválido (ej. sin ruta)", async () => {
    const req = new Request("http://localhost/api/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "algo" }),
    })

    const res = await POST(req)
    expect(res.status).toBe(400)
    expect(mocks.consumePublicRateLimit).not.toHaveBeenCalled()
  })

  it("evalúa el límite de tasa usando la IP a través de consumePublicRateLimit", async () => {
    const headers = new Headers({
      "Content-Type": "application/json",
      "x-real-ip": "203.0.113.42",
    })
    const req = new Request("http://localhost/api/track", {
      method: "POST",
      headers,
      body: JSON.stringify({ path: "/productos" }),
    })

    const res = await POST(req)
    expect(res.status).toBe(204)
    expect(mocks.consumePublicRateLimit).toHaveBeenCalledWith(
      "web-analytics",
      expect.any(Headers),
      { max: 120, windowMs: 60_000 },
    )
  })

  it("responde 429 si se excede el límite de tasa por IP", async () => {
    mocks.consumePublicRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 30 })

    const req = new Request("http://localhost/api/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: "/productos" }),
    })

    const res = await POST(req)
    expect(res.status).toBe(429)
    expect(mocks.trackWebHit).not.toHaveBeenCalled()
  })

  it("siembra cookies si trackWebHit devuelve cookiesToSet", async () => {
    mocks.trackWebHit.mockResolvedValue({
      eventId: "evt-123",
      classified: { type: "PAGE_VIEW" },
      cookiesToSet: [
        { name: "os_vid", value: "uuid-123", maxAge: 31536000 },
        { name: "os_sid", value: "uuid-456" },
      ],
    })

    const req = new Request("http://localhost/api/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: "/hombre" }),
    })

    const res = await POST(req)
    expect(res.status).toBe(204)
    expect(mocks.cookieStore.set).toHaveBeenCalledTimes(2)
    expect(mocks.cookieStore.set).toHaveBeenCalledWith(
      "os_vid",
      "uuid-123",
      expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/", maxAge: 31536000 }),
    )
    expect(mocks.cookieStore.set).toHaveBeenCalledWith(
      "os_sid",
      "uuid-456",
      expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/" }),
    )
  })

  it("pasa el consentimiento de cookies y el reenvío al servicio", async () => {
    mocks.cookieStore.get.mockImplementation((name: string) =>
      name === "onestar_cookie_consent" ? { value: "accepted" } : undefined,
    )

    const req = new Request("http://localhost/api/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: "/hombre",
        query: "fbclid=IwAR2xYz_abc-123",
        replay: "consent",
        clickedAt: 1_800_000_000_000,
      }),
    })

    const res = await POST(req)
    expect(res.status).toBe(204)
    expect(mocks.trackWebHit).toHaveBeenCalledWith(
      expect.objectContaining({
        cookieConsent: "accepted",
        consentReplay: true,
        clickedAt: 1_800_000_000_000,
      }),
    )
  })

  it("una vista normal no es reenvío y sin cookie de consentimiento pasa null", async () => {
    const req = new Request("http://localhost/api/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: "/hombre" }),
    })

    await POST(req)
    expect(mocks.trackWebHit).toHaveBeenCalledWith(
      expect.objectContaining({ cookieConsent: null, consentReplay: false, clickedAt: null }),
    )
  })

  it("rechaza un reenvío con un tipo desconocido", async () => {
    const req = new Request("http://localhost/api/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: "/hombre", replay: "otro" }),
    })

    const res = await POST(req)
    expect(res.status).toBe(400)
  })

  it("responde 204 incluso si trackWebHit falla, para no romper la navegación", async () => {
    mocks.trackWebHit.mockRejectedValue(new Error("Database connection dropped"))

    const req = new Request("http://localhost/api/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: "/productos" }),
    })

    const res = await POST(req)
    expect(res.status).toBe(204)
  })
})

describe("POST /api/track — eventos explícitos del embudo", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.cookieStore.get.mockReturnValue(undefined)
    mocks.consumePublicRateLimit.mockResolvedValue({ allowed: true })
    mocks.trackFunnelEvent.mockResolvedValue({ eventId: "evt-1", cookiesToSet: [] })
  })

  function post(body: unknown, headers: Record<string, string> = {}) {
    return POST(
      new Request("http://localhost/api/track", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
    )
  }

  it("guarda add_to_cart con el servicio de eventos, no como vista", async () => {
    mocks.cookieStore.get.mockImplementation((name: string) =>
      name === "os_vid" ? { value: "vid" } : name === "os_sid" ? { value: "sid" } : undefined,
    )

    const res = await post(
      {
        event: "add_to_cart",
        path: "/productos/vans-old-skool",
        data: { productSlug: "vans-old-skool", size: "40", price: 289000, quantity: 1, source: "ficha" },
      },
      { "user-agent": "Mozilla/5.0 (iPhone)" },
    )

    expect(res.status).toBe(204)
    expect(mocks.trackWebHit).not.toHaveBeenCalled()
    expect(mocks.trackFunnelEvent).toHaveBeenCalledWith({
      event: "add_to_cart",
      path: "/productos/vans-old-skool",
      data: { productSlug: "vans-old-skool", size: "40", price: 289000, quantity: 1, source: "ficha" },
      userAgent: "Mozilla/5.0 (iPhone)",
      visitorCookie: "vid",
      sessionCookie: "sid",
    })
  })

  it("rechaza con 400 un evento con datos de más o desconocido, sin tocar la base", async () => {
    const extra = await post({
      event: "order_created",
      path: "/checkout",
      data: { orderId: "cm1", total: 1, phone: "3001234567" },
    })
    const unknown = await post({ event: "login", path: "/", data: {} })

    expect(extra.status).toBe(400)
    expect(unknown.status).toBe(400)
    expect(mocks.consumePublicRateLimit).not.toHaveBeenCalled()
    expect(mocks.trackFunnelEvent).not.toHaveBeenCalled()
  })

  it("comparte el límite por IP con las vistas", async () => {
    mocks.consumePublicRateLimit.mockResolvedValue({ allowed: false })

    const res = await post({ event: "begin_checkout", path: "/checkout", data: { items: 1, value: 100 } })

    expect(res.status).toBe(429)
    expect(mocks.consumePublicRateLimit).toHaveBeenCalledWith("web-analytics", expect.any(Headers), expect.any(Object))
    expect(mocks.trackFunnelEvent).not.toHaveBeenCalled()
  })

  it("siembra las cookies que devuelva el servicio", async () => {
    mocks.trackFunnelEvent.mockResolvedValue({
      eventId: "evt-1",
      cookiesToSet: [{ name: "os_vid", value: "nuevo", maxAge: 31536000 }],
    })

    await post({ event: "payment_returned", path: "/checkout/success", data: { status: "approved" } })

    expect(mocks.cookieStore.set).toHaveBeenCalledWith(
      "os_vid",
      "nuevo",
      expect.objectContaining({ httpOnly: true, sameSite: "lax", maxAge: 31536000 }),
    )
  })

  it("responde 204 aunque guardar el evento falle", async () => {
    mocks.trackFunnelEvent.mockRejectedValue(new Error("db caída"))
    vi.spyOn(console, "error").mockImplementation(() => {})

    const res = await post({
      event: "payment_error",
      path: "/checkout",
      data: { provider: "epayco", reason: "script_load_failed" },
    })

    expect(res.status).toBe(204)
  })
})
