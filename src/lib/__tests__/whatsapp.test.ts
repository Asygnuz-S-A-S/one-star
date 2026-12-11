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

  it("no antepone el 57 a lo que no es un celular colombiano", () => {
    // Fijo de 7 dígitos y fijo con indicativo de ciudad: sin WhatsApp fiable.
    expect(buildColombiaWhatsappUrl("4441234", "x")).toBeNull()
    expect(buildColombiaWhatsappUrl("6044441234", "x")).toBeNull()
    // 57 seguido de algo que no es celular.
    expect(buildColombiaWhatsappUrl("576044441234", "x")).toBeNull()
    // Número de otro país con su indicativo: va tal cual.
    expect(buildColombiaWhatsappUrl("+1 555 123 4567", "x")).toBe("https://wa.me/15551234567?text=x")
  })
})
