import { describe, expect, it } from "vitest"

import { formatColombiaDate, toColombiaDateInput } from "@/lib/colombia-date"

describe("Colombia date inputs", () => {
  it("mantiene el día local al reabrir el final inclusivo de un banner", () => {
    expect(toColombiaDateInput("2024-09-01T04:59:59.999Z")).toBe("2024-08-31")
  })

  it("mantiene el día local al reabrir el inicio de un banner", () => {
    expect(toColombiaDateInput("2024-08-31T05:00:00.000Z")).toBe("2024-08-31")
  })

  it("devuelve vacío para valores ausentes o inválidos", () => {
    expect(toColombiaDateInput(null)).toBe("")
    expect(toColombiaDateInput("fecha-invalida")).toBe("")
  })
})

describe("formatColombiaDate", () => {
  it("muestra el último día de un cupón en hora de Colombia, no el día siguiente en UTC", () => {
    // Un cupón válido hasta el 31/12 se guarda como el final de ese día en Colombia.
    expect(formatColombiaDate("2026-01-01T04:59:59.999Z")).toBe("31/12/2025")
  })

  it("acepta objetos Date", () => {
    expect(formatColombiaDate(new Date("2026-06-15T05:00:00.000Z"))).toBe("15/06/2026")
  })

  it("devuelve vacío para valores ausentes o inválidos", () => {
    expect(formatColombiaDate(null)).toBe("")
    expect(formatColombiaDate(undefined)).toBe("")
    expect(formatColombiaDate("fecha-invalida")).toBe("")
  })
})
