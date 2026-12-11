import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const upsertWebVisitor = vi.fn()
const createWebEvent = vi.fn()
const deleteWebEventsOlderThan = vi.fn()
const findRecentFilterEvents = vi.fn()
const findTopCategories = vi.fn()
const findAnalyticsSummary = vi.fn()
const getFunnelReport = vi.fn()
const findTopProducts = vi.fn()
const findProductsViewedNotPurchased = vi.fn()
const findTopSearches = vi.fn()
const findTrafficSources = vi.fn()
const findCampaignRevenue = vi.fn()
const replaceVisitorMetaFbc = vi.fn()
const getAdSpendOverview = vi.fn()

vi.mock("@/server/services/ad-spend.service", () => ({
  getAdSpendOverview: (...args: unknown[]) => getAdSpendOverview(...args),
}))

vi.mock("@/server/services/funnel-analytics.service", () => ({
  getFunnelReport: (...args: unknown[]) => getFunnelReport(...args),
}))

vi.mock("@/server/repositories/web-analytics.repository", () => ({
  findCampaignRevenue: (...args: unknown[]) => findCampaignRevenue(...args),
  replaceVisitorMetaFbc: (...args: unknown[]) => replaceVisitorMetaFbc(...args),
  upsertWebVisitor: (...args: unknown[]) => upsertWebVisitor(...args),
  createWebEvent: (...args: unknown[]) => createWebEvent(...args),
  deleteWebEventsOlderThan: (...args: unknown[]) => deleteWebEventsOlderThan(...args),
  findRecentFilterEvents: (...args: unknown[]) => findRecentFilterEvents(...args),
  findTopCategories: (...args: unknown[]) => findTopCategories(...args),
  findAnalyticsSummary: (...args: unknown[]) => findAnalyticsSummary(...args),
  findTopProducts: (...args: unknown[]) => findTopProducts(...args),
  findProductsViewedNotPurchased: (...args: unknown[]) => findProductsViewedNotPurchased(...args),
  findTopSearches: (...args: unknown[]) => findTopSearches(...args),
  findTrafficSources: (...args: unknown[]) => findTrafficSources(...args),
}))

const {
  DEFAULT_RETENTION_DAYS,
  SESSION_COOKIE,
  VISITOR_COOKIE,
  cleanupOldWebEvents,
  getWebAnalyticsRetentionDays,
  getTopFilters,
  trackWebHit,
  trackFunnelEvent,
  DEFAULT_ANALYTICS_WINDOW,
  getAnalyticsDashboard,
  parseAnalyticsWindow,
  buildCampaignRoas,
  getCampaignRoasReport,
  readUtm,
} = await import("../web-analytics.service")

const UUID = "0b5f5a6e-61f2-4f0e-9d0e-2f1f4b9a7c31"
const OTHER_UUID = "8c2b1d4a-55aa-4e3f-9a11-7d6c5e4f3b22"

beforeEach(() => {
  upsertWebVisitor.mockReset().mockResolvedValue({ id: "visitor-1" })
  createWebEvent.mockReset().mockResolvedValue({ id: "event-1" })
  deleteWebEventsOlderThan.mockReset().mockResolvedValue(0)
  findRecentFilterEvents.mockReset().mockResolvedValue([])
  findTopCategories.mockReset().mockResolvedValue([])
  findAnalyticsSummary.mockReset().mockResolvedValue({ visitors: 0, sessions: 0, events: 0, productViews: 0 })
  getFunnelReport.mockReset().mockResolvedValue({ failed: false, steps: [], byCampaign: [] })
  findTopProducts.mockReset().mockResolvedValue([])
  findProductsViewedNotPurchased.mockReset().mockResolvedValue([])
  findTopSearches.mockReset().mockResolvedValue([])
  findTrafficSources.mockReset().mockResolvedValue([])
  findCampaignRevenue.mockReset().mockResolvedValue([])
  replaceVisitorMetaFbc.mockReset().mockResolvedValue(true)
  getAdSpendOverview
    .mockReset()
    .mockResolvedValue({ configured: false, lastSyncedAt: null, campaigns: [] })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe("trackWebHit — primera visita", () => {
  it("siembra las dos cookies y guarda el primer toque", async () => {
    const result = await trackWebHit({
      path: "/hombre",
      query: "?utm_source=meta&utm_campaign=remarketing",
      referrer: "https://www.instagram.com/",
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
      visitorCookie: null,
      sessionCookie: null,
    })

    expect(result.cookiesToSet.map((cookie) => cookie.name)).toEqual([
      VISITOR_COOKIE,
      SESSION_COOKIE,
    ])
    // La de visitante dura un año; la de sesión muere con la ventana.
    expect(result.cookiesToSet[0].maxAge).toBe(60 * 60 * 24 * 365)
    expect(result.cookiesToSet[1].maxAge).toBeUndefined()

    expect(upsertWebVisitor).toHaveBeenCalledWith(
      expect.objectContaining({
        landingPath: "/hombre",
        referrer: "https://www.instagram.com/",
        device: "mobile",
        utm: expect.objectContaining({ source: "meta", campaign: "remarketing" }),
      }),
    )
  })
})

describe("trackWebHit — visitante que vuelve", () => {
  it("reutiliza las cookies y no pisa el primer toque", async () => {
    const result = await trackWebHit({
      path: "/productos/tenis-one-star",
      visitorCookie: UUID,
      sessionCookie: OTHER_UUID,
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      referrer: "https://google.com",
    })

    expect(result.cookiesToSet).toHaveLength(0)
    expect(upsertWebVisitor).toHaveBeenCalledWith(
      expect.objectContaining({ anonId: UUID, landingPath: null, referrer: null }),
    )
    expect(createWebEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        visitorId: "visitor-1",
        sessionId: OTHER_UUID,
        type: "PRODUCT_VIEW",
        productSlug: "tenis-one-star",
      }),
    )
  })

  it("descarta una cookie manipulada y entrega una nueva", async () => {
    const result = await trackWebHit({
      path: "/",
      visitorCookie: "'; DROP TABLE WebEvent; --",
      sessionCookie: "cualquier-cosa",
    })

    const nuevas = result.cookiesToSet.map((cookie) => cookie.name)
    expect(nuevas).toContain(VISITOR_COOKIE)
    expect(nuevas).toContain(SESSION_COOKIE)
    expect(upsertWebVisitor).toHaveBeenCalledWith(
      expect.objectContaining({ anonId: expect.not.stringContaining("DROP") }),
    )
  })
})

describe("trackWebHit — clasificación", () => {
  it("guarda los filtros aplicados en el catálogo", async () => {
    await trackWebHit({
      path: "/mujer",
      query: "?talla=38&color=negro",
      visitorCookie: UUID,
      sessionCookie: OTHER_UUID,
    })

    expect(createWebEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "FILTER_APPLY",
        categorySlug: "mujer",
        filters: { talla: "38", color: "negro" },
      }),
    )
  })

  it("no manda `filters` cuando no hay ninguno", async () => {
    await trackWebHit({ path: "/club", visitorCookie: UUID, sessionCookie: OTHER_UUID })

    expect(createWebEvent).toHaveBeenCalledWith(
      expect.objectContaining({ filters: undefined }),
    )
  })
})

describe("getTopFilters", () => {
  it("cuenta cada valor por separado y ordena por uso", async () => {
    findRecentFilterEvents.mockResolvedValue([
      { filters: { talla: "38", color: "negro" } },
      { filters: { talla: "38" } },
      { filters: { color: "negro,blanco" } },
      { filters: null },
      { filters: "no es un objeto" },
    ])

    const top = await getTopFilters(30, 10)

    expect(top[0]).toEqual({ key: "talla", value: "38", uses: 2 })
    expect(top).toContainEqual({ key: "color", value: "negro", uses: 2 })
    expect(top).toContainEqual({ key: "color", value: "blanco", uses: 1 })
  })

  it("aguanta que no haya datos todavía", async () => {
    findRecentFilterEvents.mockResolvedValue([])

    await expect(getTopFilters()).resolves.toEqual([])
  })
})

describe("cleanupOldWebEvents", () => {
  it("usa DEFAULT_RETENTION_DAYS (180) cuando no hay variable de entorno", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-11-20T12:00:00.000Z"))
    vi.stubEnv("WEB_ANALYTICS_RETENTION_DAYS", "")
    deleteWebEventsOlderThan.mockResolvedValue(15)

    const deleted = await cleanupOldWebEvents()

    expect(deleted).toBe(15)
    expect(getWebAnalyticsRetentionDays()).toBe(DEFAULT_RETENTION_DAYS)
    const expectedCutoff = new Date(
      Date.UTC(2026, 10, 20, 12, 0, 0) - 180 * 24 * 60 * 60 * 1000,
    )
    expect(deleteWebEventsOlderThan).toHaveBeenCalledWith(expectedCutoff)
  })

  it("respeta WEB_ANALYTICS_RETENTION_DAYS cuando es un entero positivo", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-11-20T12:00:00.000Z"))
    vi.stubEnv("WEB_ANALYTICS_RETENTION_DAYS", "90")
    deleteWebEventsOlderThan.mockResolvedValue(8)

    const deleted = await cleanupOldWebEvents()

    expect(deleted).toBe(8)
    expect(getWebAnalyticsRetentionDays()).toBe(90)
    const expectedCutoff = new Date(
      Date.UTC(2026, 10, 20, 12, 0, 0) - 90 * 24 * 60 * 60 * 1000,
    )
    expect(deleteWebEventsOlderThan).toHaveBeenCalledWith(expectedCutoff)
  })

  it("cae al default si WEB_ANALYTICS_RETENTION_DAYS es inválido o no positivo", async () => {
    vi.stubEnv("WEB_ANALYTICS_RETENTION_DAYS", "-5")
    expect(getWebAnalyticsRetentionDays()).toBe(DEFAULT_RETENTION_DAYS)

    vi.stubEnv("WEB_ANALYTICS_RETENTION_DAYS", "abc")
    expect(getWebAnalyticsRetentionDays()).toBe(DEFAULT_RETENTION_DAYS)
  })
})

describe("parseAnalyticsWindow", () => {
  it("acepta solo las ventanas permitidas", () => {
    expect(parseAnalyticsWindow("1")).toBe(1)
    expect(parseAnalyticsWindow("7")).toBe(7)
    expect(parseAnalyticsWindow("30")).toBe(30)
  })

  it("cae en la ventana por defecto con basura, vacío o valores fuera de lista", () => {
    for (const entrada of [undefined, null, "", "abc", "0", "-7", "365", "7; DROP TABLE"]) {
      expect(parseAnalyticsWindow(entrada)).toBe(DEFAULT_ANALYTICS_WINDOW)
    }
  })
})

describe("getAnalyticsDashboard", () => {
  it("entrega el embudo completo tal como lo arma su servicio", async () => {
    const report = { failed: false, steps: [{ key: "viewed", people: 10 }], byCampaign: [] }
    getFunnelReport.mockResolvedValue(report)

    const panel = await getAnalyticsDashboard(7)

    expect(panel.funnel).toBe(report)
  })

  it("pide todas las secciones con la misma ventana", async () => {
    await getAnalyticsDashboard(30)

    expect(findAnalyticsSummary).toHaveBeenCalledWith(30)
    expect(getFunnelReport).toHaveBeenCalledWith(30)
    expect(findTopProducts).toHaveBeenCalledWith(30, 10)
    expect(findProductsViewedNotPurchased).toHaveBeenCalledWith(30, 10)
    expect(findTopCategories).toHaveBeenCalledWith(30, 10)
    expect(findTopSearches).toHaveBeenCalledWith(30, 10)
    expect(findTrafficSources).toHaveBeenCalledWith(30, 10)
  })

  it("usa la ventana por defecto si no se pasa ninguna", async () => {
    await getAnalyticsDashboard()

    expect(findAnalyticsSummary).toHaveBeenCalledWith(DEFAULT_ANALYTICS_WINDOW)
  })
})

describe("trackFunnelEvent", () => {
  it("guarda el evento explícito con su tipo, el slug en su columna y el detalle en `data`", async () => {
    const result = await trackFunnelEvent({
      event: "add_to_cart",
      path: "/productos/vans-old-skool/",
      data: { productSlug: "vans-old-skool", size: "40", price: 289000, quantity: 2, source: "ficha" },
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile",
      visitorCookie: UUID,
      sessionCookie: OTHER_UUID,
    })

    expect(result).toEqual({ eventId: "event-1", cookiesToSet: [] })
    expect(createWebEvent).toHaveBeenCalledWith({
      visitorId: "visitor-1",
      sessionId: OTHER_UUID,
      type: "ADD_TO_CART",
      path: "/productos/vans-old-skool",
      categorySlug: null,
      productSlug: "vans-old-skool",
      brandSlug: null,
      searchTerm: null,
      filters: undefined,
      data: { productSlug: "vans-old-skool", size: "40", price: 289000, quantity: 2, source: "ficha" },
    })
  })

  it("no toca UTM ni el clic del anuncio, y no guarda el user-agent completo", async () => {
    await trackFunnelEvent({
      event: "payment_error",
      path: "/checkout",
      data: { orderId: "ord_1", provider: "epayco", reason: "script_load_failed" },
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
      visitorCookie: UUID,
      sessionCookie: OTHER_UUID,
    })

    expect(upsertWebVisitor).toHaveBeenCalledWith({
      anonId: UUID,
      landingPath: null,
      referrer: null,
      device: "desktop",
      utm: { source: null, medium: null, campaign: null, content: null, term: null, id: null },
    })
    expect(replaceVisitorMetaFbc).not.toHaveBeenCalled()
    expect(createWebEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "PAYMENT_ERROR", productSlug: null }),
    )
  })

  it("sin cookies crea visitante y sesión, y quita las claves vacías del detalle", async () => {
    const result = await trackFunnelEvent({
      event: "payment_returned",
      path: "/checkout/success",
      data: { status: "approved", orderId: undefined },
      visitorCookie: null,
      sessionCookie: "manipulada",
    })

    expect(result.cookiesToSet.map((cookie) => cookie.name)).toEqual([VISITOR_COOKIE, SESSION_COOKIE])
    expect(upsertWebVisitor).toHaveBeenCalledWith(expect.objectContaining({ landingPath: "/checkout/success" }))
    expect(createWebEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "PAYMENT_RETURNED", data: { status: "approved" } }),
    )
  })

  it("cada evento del embudo cae en su tipo de WebEvent", async () => {
    const cases = [
      ["remove_from_cart", "REMOVE_FROM_CART"],
      ["begin_checkout", "BEGIN_CHECKOUT"],
      ["order_created", "ORDER_CREATED"],
      ["payment_opened", "PAYMENT_OPENED"],
    ] as const
    for (const [event, type] of cases) {
      createWebEvent.mockClear()
      await trackFunnelEvent({ event, path: "/checkout", data: {}, visitorCookie: UUID, sessionCookie: OTHER_UUID })
      expect(createWebEvent, event).toHaveBeenCalledWith(expect.objectContaining({ type }))
    }
  })
})

describe("readUtm — normalización", () => {
  it("baja a minúsculas y colapsa espacios en las llaves, sin tocar content ni term", () => {
    expect(
      readUtm(
        "?utm_source=Facebook&utm_medium=Paid%20%20Social&utm_campaign=Cyber_Monday" +
          "&utm_content=AdX_1&utm_term=Term_A&utm_id=%20120200000000001%20",
      ),
    ).toEqual({
      source: "facebook",
      medium: "paid social",
      campaign: "cyber_monday",
      content: "AdX_1",
      term: "Term_A",
      id: "120200000000001",
    })
  })

  it("Cyber_Monday y cyber_monday quedan como la misma campaña", () => {
    expect(readUtm("utm_campaign=Cyber_Monday").campaign).toBe(
      readUtm("utm_campaign=cyber_monday").campaign,
    )
  })

  it("un valor vacío o de puros espacios cuenta como ausente", () => {
    expect(readUtm("?utm_campaign=%20%20&utm_id=").campaign).toBeNull()
    expect(readUtm("?utm_campaign=%20%20&utm_id=").id).toBeNull()
  })

  it("manda el utm_id al visitante", async () => {
    await trackWebHit({
      path: "/",
      query: "?utm_source=meta&utm_id=120200000000001",
      visitorCookie: UUID,
      sessionCookie: OTHER_UUID,
    })

    expect(upsertWebVisitor).toHaveBeenCalledWith(
      expect.objectContaining({
        utm: expect.objectContaining({ source: "meta", id: "120200000000001" }),
      }),
    )
  })
})

describe("trackWebHit — respaldo del fbc", () => {
  const FBCLID = "IwAR2xYz_abc-123DEF"
  const NOW = new Date("2026-11-30T20:00:00.000Z")

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  function hit(overrides: Partial<Parameters<typeof trackWebHit>[0]> = {}) {
    return trackWebHit({
      path: "/hombre",
      query: `?utm_source=meta&fbclid=${FBCLID}`,
      visitorCookie: UUID,
      sessionCookie: OTHER_UUID,
      cookieConsent: "accepted",
      ...overrides,
    })
  }

  it("con consentimiento arma el fbc con la hora del clic y lo guarda", async () => {
    await hit()

    expect(replaceVisitorMetaFbc).toHaveBeenCalledWith(
      "visitor-1",
      null,
      `fb.1.${NOW.getTime()}.${FBCLID}`,
    )
    expect(createWebEvent).toHaveBeenCalledTimes(1)
  })

  it("sin consentimiento no guarda nada del clic", async () => {
    await hit({ cookieConsent: null })
    await hit({ cookieConsent: "cualquier-cosa" })

    expect(replaceVisitorMetaFbc).not.toHaveBeenCalled()
  })

  it("ignora un fbclid con caracteres que Meta no usa", async () => {
    await hit({ query: "?fbclid=<script>" })

    expect(replaceVisitorMetaFbc).not.toHaveBeenCalled()
  })

  it("no reescribe si el fbclid es el mismo que ya estaba guardado", async () => {
    upsertWebVisitor.mockResolvedValue({ id: "visitor-1", metaFbc: `fb.1.1700000000000.${FBCLID}` })

    await hit()

    expect(replaceVisitorMetaFbc).not.toHaveBeenCalled()
  })

  it("reemplaza ante un clic nuevo: el fbc NO es de primer toque", async () => {
    const viejo = "fb.1.1700000000000.IwARviejo_clic"
    upsertWebVisitor.mockResolvedValue({ id: "visitor-1", metaFbc: viejo })

    await hit()

    expect(replaceVisitorMetaFbc).toHaveBeenCalledWith(
      "visitor-1",
      viejo,
      `fb.1.${NOW.getTime()}.${FBCLID}`,
    )
  })

  it("al rechazar cookies borra el fbc guardado", async () => {
    const guardado = `fb.1.1700000000000.${FBCLID}`
    upsertWebVisitor.mockResolvedValue({ id: "visitor-1", metaFbc: guardado })

    await hit({ cookieConsent: "rejected" })

    expect(replaceVisitorMetaFbc).toHaveBeenCalledWith("visitor-1", guardado, null)
  })

  it("al rechazar sin nada guardado no escribe", async () => {
    await hit({ cookieConsent: "rejected" })

    expect(replaceVisitorMetaFbc).not.toHaveBeenCalled()
  })

  it("si guardar el fbc falla, la vista se registra igual", async () => {
    replaceVisitorMetaFbc.mockRejectedValue(new Error("base caída"))
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})

    const result = await hit()

    expect(result.eventId).toBe("event-1")
    expect(consoleError).toHaveBeenCalled()
    consoleError.mockRestore()
  })

  describe("reenvío al aceptar cookies", () => {
    it("no cuenta otra vista ni vuelve a escribir UTM ni aterrizaje", async () => {
      const result = await hit({ cookieConsent: "accepted", consentReplay: true, visitorCookie: null })

      expect(result.eventId).toBeNull()
      expect(createWebEvent).not.toHaveBeenCalled()
      expect(upsertWebVisitor).toHaveBeenCalledWith(
        expect.objectContaining({
          landingPath: null,
          referrer: null,
          utm: { source: null, medium: null, campaign: null, content: null, term: null, id: null },
        }),
      )
    })

    it("usa el instante del aterrizaje que manda el navegador, no el de aceptar", async () => {
      const aterrizaje = NOW.getTime() - 4 * 60 * 1000

      await hit({ consentReplay: true, clickedAt: aterrizaje })

      expect(replaceVisitorMetaFbc).toHaveBeenCalledWith(
        "visitor-1",
        null,
        `fb.1.${aterrizaje}.${FBCLID}`,
      )
    })

    it("descarta un instante futuro o de hace más de 7 días", async () => {
      await hit({ consentReplay: true, clickedAt: NOW.getTime() + 60_000 })
      await hit({ consentReplay: true, clickedAt: NOW.getTime() - 8 * 24 * 60 * 60 * 1000 })

      for (const call of replaceVisitorMetaFbc.mock.calls) {
        expect(call[2]).toBe(`fb.1.${NOW.getTime()}.${FBCLID}`)
      }
    })

    it("una vista normal ignora el instante que mande el navegador", async () => {
      await hit({ clickedAt: NOW.getTime() - 60_000 })

      expect(replaceVisitorMetaFbc).toHaveBeenCalledWith(
        "visitor-1",
        null,
        `fb.1.${NOW.getTime()}.${FBCLID}`,
      )
    })
  })
})

describe("buildCampaignRoas", () => {
  const spend = (campaignId: string, amount: number, extra: Record<string, unknown> = {}) => ({
    campaignId,
    campaignName: `Campaña ${campaignId}`,
    spend: amount,
    impressions: 1000,
    clicks: 10,
    currency: "COP",
    ...extra,
  })

  it("cruza por id de campaña y calcula ingresos / inversión", () => {
    const { rows, totals } = buildCampaignRoas(
      [{ utmId: "111", campaign: "nombre_viejo", orders: 3, revenue: 450_000 }],
      [spend("111", 150_000, { campaignName: "Black Week" })],
    )

    expect(rows).toEqual([
      {
        key: "id:111",
        campaignId: "111",
        campaign: "Black Week",
        spend: 150_000,
        currency: "COP",
        revenue: 450_000,
        orders: 3,
        roas: 3,
        status: "cruzada",
        currencyMismatch: false,
      },
    ])
    expect(totals).toEqual({
      spend: 150_000,
      attributedRevenue: 450_000,
      attributedOrders: 3,
      roas: 3,
      currencyMismatch: false,
    })
  })

  it("una campaña con inversión y sin ventas aparece con ROAS 0", () => {
    const { rows } = buildCampaignRoas([], [spend("222", 80_000)])

    expect(rows[0]).toMatchObject({ status: "sin-ventas", revenue: 0, orders: 0, roas: 0 })
  })

  it("inversión en cero o ausente: ROAS null, nunca división por cero, y la fila se muestra", () => {
    const { rows, totals } = buildCampaignRoas(
      [
        { utmId: "333", campaign: null, orders: 1, revenue: 90_000 },
        { utmId: "444", campaign: "organico", orders: 2, revenue: 60_000 },
      ],
      [spend("333", 0)],
    )

    expect(rows.find((row) => row.campaignId === "333")).toMatchObject({
      status: "cruzada",
      spend: 0,
      roas: null,
    })
    expect(rows.find((row) => row.campaignId === "444")).toMatchObject({
      status: "sin-inversion",
      campaign: "organico",
      spend: null,
      roas: null,
    })
    expect(totals.roas).toBeNull()
  })

  it("marca sin utm_id y deja lo directo de último, sin descartar nada", () => {
    const { rows } = buildCampaignRoas(
      [
        { utmId: null, campaign: null, orders: 5, revenue: 900_000 },
        { utmId: null, campaign: "newsletter", orders: 1, revenue: 30_000 },
        { utmId: "555", campaign: null, orders: 1, revenue: 20_000 },
      ],
      [spend("111", 10_000)],
    )

    expect(rows.map((row) => [row.status, row.campaign])).toEqual([
      ["sin-ventas", "Campaña 111"],
      ["sin-inversion", "utm_id 555"],
      ["sin-utm-id", "newsletter"],
      ["directo", "Directo / sin campaña"],
    ])
  })

  it("no divide ingresos en COP entre inversión en otra moneda", () => {
    const { rows, totals } = buildCampaignRoas(
      [{ utmId: "666", campaign: null, orders: 1, revenue: 400_000 }],
      [spend("666", 100, { currency: "USD" }), spend("777", 50_000)],
    )

    expect(rows.find((row) => row.campaignId === "666")).toMatchObject({
      roas: null,
      currencyMismatch: true,
      currency: "USD",
    })
    expect(totals).toMatchObject({ spend: 50_000, attributedRevenue: 0, currencyMismatch: true })
  })

  it("si una campaña llega en dos monedas, suma y no calcula ROAS", () => {
    const { rows } = buildCampaignRoas(
      [],
      [spend("888", 100), spend("888", 50, { currency: "USD", campaignName: null })],
    )

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ spend: 150, currencyMismatch: true, roas: null })
  })

  it("ordena por inversión de mayor a menor", () => {
    const { rows } = buildCampaignRoas([], [spend("1", 10), spend("2", 30), spend("3", 20)])

    expect(rows.map((row) => row.campaignId)).toEqual(["2", "3", "1"])
  })
})

describe("getCampaignRoasReport", () => {
  it("cruza las ventas con la inversión de la misma ventana", async () => {
    const now = new Date("2026-12-01T01:00:00.000Z")
    const lastSyncedAt = new Date("2026-11-30T18:00:00.000Z")
    findCampaignRevenue.mockResolvedValue([
      { utmId: "111", campaign: "bw", orders: 2, revenue: 300_000 },
    ])
    getAdSpendOverview.mockResolvedValue({
      configured: true,
      lastSyncedAt,
      campaigns: [
        {
          campaignId: "111",
          campaignName: "BW",
          spend: 100_000,
          impressions: 1,
          clicks: 1,
          currency: "COP",
        },
      ],
    })

    const report = await getCampaignRoasReport(7, now)

    expect(findCampaignRevenue).toHaveBeenCalledWith(7, now)
    expect(getAdSpendOverview).toHaveBeenCalledWith(7, now)
    expect(report).toMatchObject({ configured: true, failed: false, lastSyncedAt })
    expect(report.rows[0]).toMatchObject({ campaignId: "111", roas: 3 })
  })

  it("si la base falla, informa el error sin tumbar el panel", async () => {
    findCampaignRevenue.mockRejectedValue(new Error("relation AdSpendDaily does not exist"))
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})

    const report = await getCampaignRoasReport(7)
    const panel = await getAnalyticsDashboard(7)

    expect(report).toMatchObject({ failed: true, configured: false, rows: [] })
    expect(panel.campaignRoas.failed).toBe(true)
    expect(panel.funnel).toBeDefined()
    consoleError.mockRestore()
  })

  it("el panel incluye el ROAS de la misma ventana", async () => {
    const panel = await getAnalyticsDashboard(30)

    expect(findCampaignRevenue).toHaveBeenCalledWith(30, expect.any(Date))
    expect(panel.campaignRoas).toMatchObject({ configured: false, failed: false, rows: [] })
  })
})
