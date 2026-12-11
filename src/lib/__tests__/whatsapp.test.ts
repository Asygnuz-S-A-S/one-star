import { describe, expect, it } from "vitest"
import { buildColombiaWhatsappUrl, buildWhatsappUrl } from "@/lib/whatsapp"

describe("buildWhatsappUrl", () => {
  it("deja solo dígitos y codifica el mensaje", () => {
    expect(buildWhatsappUrl("+57 300 123 4567", "Hola, ¿talla 40?")).toBe(
      "https://wa.me/573001234567?text=Hola%2C%20%C2%BFtalla%2040%3F"
    )
  })

  it("devuelve null sin número usable", () => {
    expect(buildWhatsappUrl(null, "x")).toBeNull()
    expect(buildWhatsappUrl("abc", "x")).toBeNull()
  })
})

describe("buildColombiaWhatsappUrl", () => {
  it("antepone el 57 al celular que guarda el checkout", () => {
    expect(buildColombiaWhatsappUrl("3001234567", "Hola")).toBe("https://wa.me/573001234567?text=Hola")
  })

  it("no duplica el indicativo si ya viene", () => {
    expect(buildColombiaWhatsappUrl("+57 300 123 4567", "Hola")).toBe("https://wa.me/573001234567?text=Hola")
  })

  it("devuelve null sin número usable", () => {
    expect(buildColombiaWhatsappUrl(null, "x")).toBeNull()
    expect(buildColombiaWhatsappUrl("123", "x")).toBeNull()
  })
})
