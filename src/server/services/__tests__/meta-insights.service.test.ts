import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

vi.mock("@/server/services/store-settings.service", () => ({
  getMetaMarketingCredentials: vi.fn(),
}))

import {
  MAX_INSIGHTS_PAGES,
  buildInsightsUrl,
  fetchCampaignInsights,
  parseMetaAmount,
  parseMetaCount,
} from "../meta-insights.service"
import { getMetaMarketingCredentials } from "@/server/services/store-settings.service"

const mockCredentials = vi.mocked(getMetaMarketingCredentials)

const TOKEN = "EAAG-token-de-prueba-ads-read-1234"
const RANGE = { since: "2026-11-01", until: "2026-11-30" }

const fetchMock = vi.fn()

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function insightRow(overrides: Record<string, unknown> = {}) {
  return {
    campaign_id: "120200000000001",
    campaign_name: "Black Week Vans",
    spend: "152340.50",
    impressions: "48211",
    clicks: "913",
    date_start: "2026-11-28",
    date_stop: "2026-11-28",
    account_currency: "COP",
    ...overrides,
  }
}

let consoleError: ReturnType<typeof vi.spyOn>
let consoleWarn: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  mockCredentials.mockReset().mockResolvedValue({ adAccountId: "987654321", accessToken: TOKEN })
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {})
  consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  consoleError.mockRestore()
  consoleWarn.mockRestore()
})

/** Nada de lo que se escribe en el log puede llevar el token. */
function expectTokenNeverLogged() {
  const logged = JSON.stringify([...consoleError.mock.calls, ...consoleWarn.mock.calls])
  expect(logged).not.toContain(TOKEN)
}

describe("parseMetaAmount", () => {
  it("convierte el gasto que Meta manda como texto", () => {
    expect(parseMetaAmount("152340.50")).toBe(152340.5)
    expect(parseMetaAmount(" 0 ")).toBe(0)
    expect(parseMetaAmount("12.345")).toBe(12.35)
    expect(parseMetaAmount(99.999)).toBe(100)
  })

  it("rechaza lo que no es un número no negativo legible", () => {
    expect(parseMetaAmount("")).toBeNull()
    expect(parseMetaAmount("abc")).toBeNull()
    expect(parseMetaAmount("-5")).toBeNull()
    expect(parseMetaAmount("1,5")).toBeNull()
    expect(parseMetaAmount(null)).toBeNull()
    expect(parseMetaAmount(Number.NaN)).toBeNull()
    expect(parseMetaAmount("99999999999")).toBeNull()
  })
})

describe("parseMetaCount", () => {
  it("devuelve enteros no negativos y 0 ante lo ilegible", () => {
    expect(parseMetaCount("48211")).toBe(48211)
    expect(parseMetaCount(12.7)).toBe(12)
    expect(parseMetaCount("12.7")).toBe(0)
    expect(parseMetaCount(undefined)).toBe(0)
    expect(parseMetaCount(-3)).toBe(0)
    expect(parseMetaCount("99999999999")).toBe(2_147_483_647)
  })
})

describe("buildInsightsUrl", () => {
  it("pide la inversión diaria por campaña con el rango en JSON", () => {
    const url = new URL(buildInsightsUrl("987654321", RANGE))

    expect(url.origin).toBe("https://graph.facebook.com")
    expect(url.pathname).toBe("/v21.0/act_987654321/insights")
    expect(url.searchParams.get("level")).toBe("campaign")
    expect(url.searchParams.get("time_increment")).toBe("1")
    expect(url.searchParams.get("fields")).toBe(
      "campaign_id,campaign_name,spend,impressions,clicks,date_start,account_currency",
    )
    expect(JSON.parse(url.searchParams.get("time_range") ?? "")).toEqual(RANGE)
    expect(url.searchParams.has("access_token")).toBe(false)
  })
})

describe("fetchCampaignInsights", () => {
  it("no llama a Meta si faltan credenciales", async () => {
    mockCredentials.mockResolvedValue(null)

    await expect(fetchCampaignInsights(RANGE)).resolves.toEqual({
      ok: false,
      reason: "not-configured",
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("rechaza un rango mal formado o invertido sin llamar a Meta", async () => {
    const invertido = await fetchCampaignInsights({ since: "2026-11-30", until: "2026-11-01" })
    const malo = await fetchCampaignInsights({ since: "ayer", until: "2026-11-01" })

    expect(invertido).toMatchObject({ ok: false, reason: "invalid-range" })
    expect(malo).toMatchObject({ ok: false, reason: "invalid-range" })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("manda el token en la cabecera y convierte las filas", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [insightRow()] }))

    const result = await fetchCampaignInsights(RANGE)

    expect(result).toEqual({
      ok: true,
      adAccountId: "987654321",
      pages: 1,
      truncated: false,
      skipped: 0,
      rows: [
        {
          campaignId: "120200000000001",
          campaignName: "Black Week Vans",
          date: "2026-11-28",
          spend: 152340.5,
          impressions: 48211,
          clicks: 913,
          currency: "COP",
        },
      ],
    })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).not.toContain(TOKEN)
    expect(init.headers).toEqual({ Authorization: `Bearer ${TOKEN}` })
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it("respeta la moneda de la cuenta en vez de asumir COP", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ data: [insightRow({ account_currency: "usd", spend: "40.10" })] }),
    )

    const result = await fetchCampaignInsights(RANGE)

    expect(result.ok && result.rows[0]).toMatchObject({ currency: "USD", spend: 40.1 })
  })

  it("recorre todas las páginas de paging.next", async () => {
    const next = "https://graph.facebook.com/v21.0/act_987654321/insights?after=abc"
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ data: [insightRow()], paging: { next } }))
      .mockResolvedValueOnce(
        jsonResponse({ data: [insightRow({ date_start: "2026-11-29" })], paging: {} }),
      )

    const result = await fetchCampaignInsights(RANGE)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1][0]).toBe(next)
    expect(result).toMatchObject({ ok: true, pages: 2, truncated: false })
    expect(result.ok && result.rows.map((row) => row.date)).toEqual(["2026-11-28", "2026-11-29"])
  })

  it("se detiene en el tope de páginas y avisa que quedó incompleta", async () => {
    const next = "https://graph.facebook.com/v21.0/act_987654321/insights?after=siempre"
    fetchMock.mockImplementation(async () => jsonResponse({ data: [insightRow()], paging: { next } }))

    const result = await fetchCampaignInsights(RANGE)

    expect(fetchMock).toHaveBeenCalledTimes(MAX_INSIGHTS_PAGES)
    expect(result).toMatchObject({ ok: true, pages: MAX_INSIGHTS_PAGES, truncated: true })
    expect(consoleWarn).toHaveBeenCalled()
  })

  it("no sigue una paginación hacia otro dominio (ahí iría el token)", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: [insightRow()], paging: { next: "https://evil.example/robar" } }),
    )

    const result = await fetchCampaignInsights(RANGE)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ ok: false, reason: "invalid-response" })
  })

  it("omite filas incompletas o con gasto ilegible y las cuenta", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        data: [
          insightRow(),
          insightRow({ campaign_id: undefined }),
          insightRow({ spend: "n/a" }),
          insightRow({ date_start: "28/11/2026" }),
          insightRow({ account_currency: undefined }),
          "basura",
        ],
      }),
    )

    const result = await fetchCampaignInsights(RANGE)

    expect(result).toMatchObject({ ok: true, skipped: 5 })
    expect(result.ok && result.rows).toHaveLength(1)
  })

  it("deja el nombre en null cuando Meta no lo manda", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [insightRow({ campaign_name: "  " })] }))

    const result = await fetchCampaignInsights(RANGE)

    expect(result.ok && result.rows[0].campaignName).toBeNull()
  })

  it("devuelve el error de la Graph API sin lanzar y sin filtrar el token", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          error: {
            message: `Invalid OAuth access token - Cannot parse access token ${TOKEN}`,
            type: "OAuthException",
            code: 190,
          },
        },
        400,
      ),
    )

    const result = await fetchCampaignInsights(RANGE)

    expect(result).toMatchObject({ ok: false, reason: "http-error" })
    const detail = result.ok ? "" : (result.detail ?? "")
    expect(detail).toContain("HTTP 400")
    expect(detail).toContain("código 190")
    expect(detail).not.toContain(TOKEN)
    expect(consoleError.mock.calls[0][0]).toContain("[meta-insights]")
    expectTokenNeverLogged()
  })

  it("usa el texto crudo cuando el error no es JSON", async () => {
    fetchMock.mockResolvedValue(new Response("Service Unavailable", { status: 503 }))

    const result = await fetchCampaignInsights(RANGE)

    expect(result).toEqual({
      ok: false,
      reason: "http-error",
      detail: "HTTP 503: Service Unavailable",
    })
  })

  it("informa el timeout de 8 s sin lanzar", async () => {
    const timeout = new Error("The operation was aborted due to timeout")
    timeout.name = "TimeoutError"
    fetchMock.mockRejectedValue(timeout)

    const result = await fetchCampaignInsights(RANGE)

    expect(result).toEqual({
      ok: false,
      reason: "request-failed",
      detail: "Meta no respondió en 8 s",
    })
  })

  it("quita el token de un error de red que lo repita", async () => {
    fetchMock.mockRejectedValue(new Error(`fallo con access_token=${TOKEN}&x=1`))

    const result = await fetchCampaignInsights(RANGE)

    expect(result).toMatchObject({ ok: false, reason: "request-failed" })
    expect(result.ok ? "" : result.detail).not.toContain(TOKEN)
    expectTokenNeverLogged()
  })

  it("acepta un error que no es instancia de Error", async () => {
    fetchMock.mockRejectedValue("sin red")

    const result = await fetchCampaignInsights(RANGE)

    expect(result).toEqual({ ok: false, reason: "request-failed", detail: "sin red" })
  })

  it("trata una respuesta que no es JSON como inválida", async () => {
    fetchMock.mockResolvedValue(new Response("<html>", { status: 200 }))

    await expect(fetchCampaignInsights(RANGE)).resolves.toMatchObject({
      ok: false,
      reason: "invalid-response",
    })
  })

  it("trata una respuesta sin `data` como inválida", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ resultado: [] }))

    await expect(fetchCampaignInsights(RANGE)).resolves.toMatchObject({
      ok: false,
      reason: "invalid-response",
    })
  })
})
