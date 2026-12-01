import { describe, expect, it } from "vitest"
import { campaignWindow, dateOnlyToUtc } from "../campaign-window"

describe("campaignWindow", () => {
  it("cuenta días calendario de Colombia que terminan hoy", () => {
    // 30 de noviembre, 20:00 en Colombia (ya es 1 de diciembre en UTC).
    const now = new Date("2026-12-01T01:00:00.000Z")

    expect(campaignWindow(7, now)).toEqual({
      since: "2026-11-24",
      until: "2026-11-30",
      sinceInstant: new Date("2026-11-24T05:00:00.000Z"),
    })
  })

  it("«Hoy» empieza a la medianoche de Colombia", () => {
    const now = new Date("2026-11-30T05:30:00.000Z") // 00:30 en Colombia

    expect(campaignWindow(1, now)).toEqual({
      since: "2026-11-30",
      until: "2026-11-30",
      sinceInstant: new Date("2026-11-30T05:00:00.000Z"),
    })
  })

  it("cruza meses y aguanta valores raros", () => {
    const now = new Date("2026-03-01T15:00:00.000Z")

    expect(campaignWindow(30, now).since).toBe("2026-01-31")
    expect(campaignWindow(0, now).since).toBe("2026-03-01")
    expect(campaignWindow(Number.NaN, now).since).toBe("2026-03-01")
    expect(campaignWindow(2.9, now).since).toBe("2026-02-28")
  })
})

describe("dateOnlyToUtc", () => {
  it("lleva el día a medianoche UTC, como Prisma guarda @db.Date", () => {
    expect(dateOnlyToUtc("2026-11-28").toISOString()).toBe("2026-11-28T00:00:00.000Z")
  })
})
