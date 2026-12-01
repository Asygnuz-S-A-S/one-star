import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const { findVisitorAttribution } = vi.hoisted(() => ({ findVisitorAttribution: vi.fn() }))

vi.mock("@/server/repositories/attribution.repository", () => ({ findVisitorAttribution }))

import { buildPurchaseAttribution } from "../attribution.service"

const VISITANTE = {
  id: "visitor-1",
  metaFbc: null as string | null,
  utmId: "120212",
  utmSource: "meta",
  utmMedium: "paid",
  utmCampaign: "cyber_monday",
  utmContent: "ad-9",
  utmTerm: "adset-3",
}

beforeEach(() => {
  vi.clearAllMocks()
  findVisitorAttribution.mockResolvedValue(VISITANTE)
})

describe("buildPurchaseAttribution", () => {
  it("congela los UTM del visitante y los identificadores del clic", async () => {
    const result = await buildPurchaseAttribution({
      visitorAnonId: "anon-1",
      fbc: "fb.1.1700000000000.ABC",
      fbp: "fb.1.1700000000000.999",
      userAgent: "Mozilla/5.0",
    })

    expect(findVisitorAttribution).toHaveBeenCalledWith("anon-1")
    expect(result.attributionUtmId).toBe("120212")
    expect(result.attributionUtmCampaign).toBe("cyber_monday")
    expect(result.webVisitorId).toBe("anon-1")
    expect(result.metaFbc).toBe("fb.1.1700000000000.ABC")
    expect(result.metaFbp).toBe("fb.1.1700000000000.999")
    expect(result.metaUserAgent).toBe("Mozilla/5.0")
  })

  it("sin cookie de visitante no consulta la base y deja los UTM vacíos", async () => {
    const result = await buildPurchaseAttribution({ visitorAnonId: null, fbc: "fb.1.2.X" })

    expect(findVisitorAttribution).not.toHaveBeenCalled()
    expect(result.attributionUtmCampaign).toBeNull()
    expect(result.webVisitorId).toBeNull()
    expect(result.metaFbc).toBe("fb.1.2.X")
  })

  it("no guarda el user-agent si no hay nada que atribuir", async () => {
    findVisitorAttribution.mockResolvedValue(null)

    const result = await buildPurchaseAttribution({
      visitorAnonId: "anon-1",
      userAgent: "Mozilla/5.0",
    })

    // Sin `fbc` ni `fbp` no hay clic de Meta que amarrar: mandarle el navegador
    // de alguien que además no aceptó cookies sería recoger de más por nada.
    expect(result.metaUserAgent).toBeNull()
  })

  it("una falla al leer el visitante no tumba la compra", async () => {
    findVisitorAttribution.mockRejectedValue(new Error("base caída"))

    const result = await buildPurchaseAttribution({ visitorAnonId: "anon-1", fbp: "fb.1.2.3" })

    expect(result.attributionUtmCampaign).toBeNull()
    expect(result.metaFbp).toBe("fb.1.2.3")
  })

  it("recorta valores larguísimos y descarta los vacíos", async () => {
    findVisitorAttribution.mockResolvedValue({ ...VISITANTE, utmCampaign: "x".repeat(900), utmTerm: "   " })

    const result = await buildPurchaseAttribution({ visitorAnonId: "anon-1" })

    expect(result.attributionUtmCampaign).toHaveLength(400)
    expect(result.attributionUtmTerm).toBeNull()
  })

  it("usa el fbc del visitante cuando la cookie no llegó (píxel bloqueado)", async () => {
    findVisitorAttribution.mockResolvedValue({ ...VISITANTE, metaFbc: "fb.1.999.SERVIDOR" })

    const result = await buildPurchaseAttribution({
      visitorAnonId: "anon-1",
      fbc: null,
      userAgent: "Mozilla/5.0",
    })

    expect(result.metaFbc).toBe("fb.1.999.SERVIDOR")
    // Con un fbc de respaldo sí hay qué atribuir, así que el user-agent suma.
    expect(result.metaUserAgent).toBe("Mozilla/5.0")
  })

  it("la cookie le gana al respaldo: el píxel la refresca con cada clic nuevo", async () => {
    findVisitorAttribution.mockResolvedValue({ ...VISITANTE, metaFbc: "fb.1.111.VIEJO" })

    const result = await buildPurchaseAttribution({
      visitorAnonId: "anon-1",
      fbc: "fb.1.999.NUEVO",
    })

    expect(result.metaFbc).toBe("fb.1.999.NUEVO")
  })
})
