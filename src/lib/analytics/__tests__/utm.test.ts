import { describe, expect, it } from "vitest"
import { normalizeUtmValue } from "../utm"

describe("normalizeUtmValue", () => {
  it("baja a minúsculas y colapsa espacios", () => {
    expect(normalizeUtmValue("Cyber_Monday")).toBe("cyber_monday")
    expect(normalizeUtmValue("  Paid \t Social\n")).toBe("paid social")
  })

  it("vacío o ausente es null", () => {
    expect(normalizeUtmValue("   ")).toBeNull()
    expect(normalizeUtmValue("")).toBeNull()
    expect(normalizeUtmValue(null)).toBeNull()
    expect(normalizeUtmValue(undefined)).toBeNull()
  })
})
