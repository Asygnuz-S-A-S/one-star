import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

vi.mock("server-only", () => ({}))

import {
  fetchAddiConfig,
  getAddiWidgetEvaluation,
  clearAddiConfigCacheForTesting,
  getAddiAllySlug,
  getAddiFallbackRange,
} from "../addi-config.service"

const mockActiveResponse = {
  minAmount: 50000,
  maxAmount: 3000000,
  policy: {
    discount: 10,
    productType: "ADDI_PAGO",
    policyMaxAmount: 600000,
    isVisible: true,
  },
  widgetConfig: {
    widgetVersion: "ADDI_TEMPLATE_01_LOCAL",
    widgetShowPreapproval: true,
  },
  isActiveAlly: true,
  isActivePayNow: true,
}

describe("Addi Config Service", () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    clearAddiConfigCacheForTesting()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it("utiliza el slug por defecto si no está definida la variable de entorno", () => {
    delete process.env.ADDI_ALLY_SLUG
    expect(getAddiAllySlug()).toBe("onestar-ecommerce")
  })

  it("utiliza la variable de entorno ADDI_ALLY_SLUG si está configurada", () => {
    process.env.ADDI_ALLY_SLUG = "custom-ally"
    expect(getAddiAllySlug()).toBe("custom-ally")
    delete process.env.ADDI_ALLY_SLUG
  })

  it("retorna disponible y en rango para un monto válido", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockActiveResponse,
    }) as unknown as typeof fetch

    const result = await getAddiWidgetEvaluation(180000)

    expect(result).not.toBeNull()
    expect(result?.available).toBe(true)
    expect(result?.inRange).toBe(true)
    expect(result?.minAmount).toBe(50000)
    expect(result?.maxAmount).toBe(3000000)
    expect(result?.outOfRangeNotice).toBeUndefined()
    expect(result?.requestedAmount).toBe(180000)
  })

  it("retorna no disponible si el aliado está inactivo (isActiveAlly: false)", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ...mockActiveResponse,
        isActiveAlly: false,
      }),
    }) as unknown as typeof fetch

    const result = await getAddiWidgetEvaluation(180000)

    expect(result).not.toBeNull()
    expect(result?.available).toBe(false)
    expect(result?.inRange).toBe(false)
  })

  it("retorna no disponible si la política no es visible (policy.isVisible: false)", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ...mockActiveResponse,
        policy: {
          ...mockActiveResponse.policy,
          isVisible: false,
        },
      }),
    }) as unknown as typeof fetch

    const result = await getAddiWidgetEvaluation(180000)

    expect(result).not.toBeNull()
    expect(result?.available).toBe(false)
  })

  it("muestra aviso de rango si el monto está por debajo del mínimo", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockActiveResponse,
    }) as unknown as typeof fetch

    const result = await getAddiWidgetEvaluation(30000)

    expect(result).not.toBeNull()
    expect(result?.available).toBe(true)
    expect(result?.inRange).toBe(false)
    expect(result?.outOfRangeNotice).toMatch(/Addi aplica para compras entre/i)
    expect(result?.outOfRangeNotice).toContain("50.000")
  })

  it("muestra aviso de rango si el monto está por encima del máximo", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockActiveResponse,
    }) as unknown as typeof fetch

    const result = await getAddiWidgetEvaluation(4500000)

    expect(result).not.toBeNull()
    expect(result?.available).toBe(true)
    expect(result?.inRange).toBe(false)
    expect(result?.outOfRangeNotice).toMatch(/Addi aplica para compras entre/i)
    expect(result?.outOfRangeNotice).toContain("3.000.000")
  })

  it("maneja errores de red y HTTP 500 silenciosamente sin lanzar excepciones", async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error("Network timeout")) as unknown as typeof fetch

    const result = await getAddiWidgetEvaluation(200000)
    expect(result).toMatchObject({ available: true, inRange: true, source: "fallback" })

    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
    }) as unknown as typeof fetch

    clearAddiConfigCacheForTesting()
    const result500 = await fetchAddiConfig()
    expect(result500).toBeNull()
  })

  it("nunca altera el precio con el campo policy.discount (es solo visual)", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockActiveResponse, // discount: 10
    }) as unknown as typeof fetch

    const result = await getAddiWidgetEvaluation(250000)
    expect(result?.requestedAmount).toBe(250000)
  })
  it("consulta a Addi una sola vez para todos los precios (rango evaluado localmente)", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockActiveResponse,
    })
    global.fetch = fetchMock as unknown as typeof fetch

    const amounts = [189900, 349000, 499900, 30000, 4500000]
    const results = await Promise.all(amounts.map((amount) => getAddiWidgetEvaluation(amount)))

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toContain("requestedamount=100000")
    expect(results.map((r) => r?.inRange)).toEqual([true, true, true, false, false])
  })

  it("guarda la falla y no vuelve a llamar a Addi en cada visita", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500 })
    global.fetch = fetchMock as unknown as typeof fetch

    for (let i = 0; i < 20; i++) {
      expect((await getAddiWidgetEvaluation(200000 + i))?.source).toBe("fallback")
    }
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("si Addi bloquea (403/429) espera 15 min antes de reintentar", async () => {
    const start = Date.now()
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(start)
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 403 })
      .mockResolvedValue({ ok: true, status: 200, json: async () => mockActiveResponse })
    global.fetch = fetchMock as unknown as typeof fetch

    expect(await fetchAddiConfig()).toBeNull()

    nowSpy.mockReturnValue(start + 10 * 60 * 1000)
    expect(await fetchAddiConfig()).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    nowSpy.mockReturnValue(start + 16 * 60 * 1000)
    expect(await fetchAddiConfig()).toEqual(mockActiveResponse)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("una falla de red se reintenta después de 5 min", async () => {
    const start = Date.now()
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(start)
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("ECONNRESET"))
      .mockResolvedValue({ ok: true, status: 200, json: async () => mockActiveResponse })
    global.fetch = fetchMock as unknown as typeof fetch

    expect(await fetchAddiConfig()).toBeNull()
    nowSpy.mockReturnValue(start + 6 * 60 * 1000)
    expect(await fetchAddiConfig()).toEqual(mockActiveResponse)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  describe("respaldo cuando el servidor no puede leer la configuración de Addi", () => {
    afterEach(() => {
      delete process.env.ADDI_MIN_AMOUNT
      delete process.env.ADDI_MAX_AMOUNT
    })

    it("si Addi bloquea la IP (403) muestra Addi con el rango fijo en vez de esconderlo", async () => {
      global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 403 }) as unknown as typeof fetch

      const result = await getAddiWidgetEvaluation(180000)

      expect(result).toMatchObject({
        available: true,
        inRange: true,
        minAmount: 50000,
        maxAmount: 3000000,
        allySlug: "onestar-ecommerce",
        source: "fallback",
      })
      expect(result?.outOfRangeNotice).toBeUndefined()
    })

    it("con el rango fijo, un monto fuera de rango muestra el aviso", async () => {
      global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 }) as unknown as typeof fetch

      const result = await getAddiWidgetEvaluation(30000)

      expect(result?.available).toBe(true)
      expect(result?.inRange).toBe(false)
      expect(result?.outOfRangeNotice).toContain("Addi aplica para compras entre")
    })

    it("toma el rango de ADDI_MIN_AMOUNT y ADDI_MAX_AMOUNT", async () => {
      process.env.ADDI_MIN_AMOUNT = "80000"
      process.env.ADDI_MAX_AMOUNT = "1500000"
      global.fetch = vi.fn().mockRejectedValue(new Error("ECONNRESET")) as unknown as typeof fetch

      expect((await getAddiWidgetEvaluation(60000))?.inRange).toBe(false)
      expect((await getAddiWidgetEvaluation(900000))?.inRange).toBe(true)
      expect((await getAddiWidgetEvaluation(2000000))?.inRange).toBe(false)
    })

    it("ignora valores inválidos o un mínimo mayor que el máximo", () => {
      process.env.ADDI_MIN_AMOUNT = "abc"
      process.env.ADDI_MAX_AMOUNT = "-5"
      expect(getAddiFallbackRange()).toEqual({ minAmount: 50000, maxAmount: 3000000 })

      process.env.ADDI_MIN_AMOUNT = "4000000"
      process.env.ADDI_MAX_AMOUNT = "1000000"
      expect(getAddiFallbackRange()).toEqual({ minAmount: 50000, maxAmount: 3000000 })
    })

    it("si Addi sí responde, manda su configuración y no el respaldo", async () => {
      process.env.ADDI_MIN_AMOUNT = "999999"
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockActiveResponse,
      }) as unknown as typeof fetch

      const result = await getAddiWidgetEvaluation(180000)
      expect(result).toMatchObject({ source: "addi", minAmount: 50000, inRange: true })
    })

    it("un aliado inactivo según Addi sigue oculto aunque exista el respaldo", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ ...mockActiveResponse, isActiveAlly: false }),
      }) as unknown as typeof fetch

      expect((await getAddiWidgetEvaluation(180000))?.available).toBe(false)
    })
  })
})
