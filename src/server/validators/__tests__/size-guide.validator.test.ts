import { describe, expect, it } from "vitest"

import { sizeGuideInputSchema } from "../size-guide.validator"

const base = {
  name: "Guía de tallas Converse One Star",
  brandId: "",
  imageUrl: "https://res.cloudinary.com/demo/image/upload/v1/one-star/guias/one-star.png",
  chartText: "",
  note: "",
  references: "A16123, A20116C\nA16660",
  isActive: true,
}

describe("sizeGuideInputSchema", () => {
  it("normaliza referencias y deja en null lo opcional vacío", () => {
    const parsed = sizeGuideInputSchema.parse(base)
    expect(parsed.references).toEqual(["A16123", "A20116C", "A16660"])
    expect(parsed.brandId).toBeNull()
    expect(parsed.chartText).toBeNull()
    expect(parsed.note).toBeNull()
  })

  it("acepta la lista de referencias como arreglo", () => {
    expect(sizeGuideInputSchema.parse({ ...base, references: ["a08263c", "A17198"] }).references).toEqual(["A08263C", "A17198"])
  })

  it("exige nombre, imagen de un dominio permitido y al menos una referencia", () => {
    expect(sizeGuideInputSchema.safeParse({ ...base, name: "x" }).success).toBe(false)
    expect(sizeGuideInputSchema.safeParse({ ...base, imageUrl: "" }).success).toBe(false)
    expect(sizeGuideInputSchema.safeParse({ ...base, imageUrl: "https://sitio-raro.com/tabla.png" }).success).toBe(false)
    const sinRefs = sizeGuideInputSchema.safeParse({ ...base, references: " , " })
    expect(sinRefs.success).toBe(false)
    expect(sinRefs.error?.issues[0]?.message).toContain("referencia")
  })

  it("acepta rutas internas para la imagen", () => {
    expect(sizeGuideInputSchema.safeParse({ ...base, imageUrl: "/size-guides/converse.jpg" }).success).toBe(true)
  })
})
