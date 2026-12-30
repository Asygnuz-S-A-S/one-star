import { describe, expect, it } from "vitest"

import { matchesReferences, normalizeReference, parseReferences, referenceVariants } from "../size-guide-match"

describe("size-guide-match", () => {
  it("normaliza a mayúsculas sin espacios, guiones ni puntos", () => {
    expect(normalizeReference(" a16123-c ")).toBe("A16123C")
    expect(normalizeReference("vn000.ehs_emh")).toBe("VN000EHSEMH")
  })

  it("parte el texto del admin en referencias únicas y descarta lo muy corto", () => {
    expect(parseReferences("A16123, a20116c\nA16123C  A16660;x")).toEqual(["A16123", "A20116C", "A16123C", "A16660"])
    expect(parseReferences("   ")).toEqual([])
  })

  it("una referencia de Converse vale con y sin la C final", () => {
    expect(referenceVariants("A16123")).toEqual(["A16123", "A16123C"])
    expect(referenceVariants("A16123C")).toEqual(["A16123C", "A16123"])
    expect(referenceVariants("VN000EHSEMH")).toEqual(["VN000EHSEMH", "VN000EHSEMHC"])
    expect(referenceVariants("")).toEqual([])
  })

  it("reconoce el producto por su código exacto, no por el comienzo", () => {
    expect(matchesReferences(["A16123C"], ["A16123"])).toBe(true)
    expect(matchesReferences(["a16123c", "A16123C_7"], ["A16123C"])).toBe(true)
    expect(matchesReferences(["A20130C"], ["A2013"])).toBe(false)
    expect(matchesReferences(["A20130C"], [])).toBe(false)
    expect(matchesReferences([""], ["A2013"])).toBe(false)
  })
})
