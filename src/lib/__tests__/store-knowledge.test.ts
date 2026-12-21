import { describe, expect, it } from "vitest"

import { EXPRESS_SHIPPING_COST, STANDARD_SHIPPING_COST, STANDARD_SHIPPING_THRESHOLD } from "../shipping"
import { buildStoreKnowledge, STORE_KNOWLEDGE } from "../store-knowledge"

const cop = (value: number) => `$${value.toLocaleString("es-CO")}`

describe("STORE_KNOWLEDGE", () => {
  it("usa los mismos valores de envío que cobra el checkout", () => {
    expect(STORE_KNOWLEDGE).toContain(`Envío estándar: ${cop(STANDARD_SHIPPING_COST)}`)
    expect(STORE_KNOWLEDGE).toContain(`gratis en compras desde ${cop(STANDARD_SHIPPING_THRESHOLD)}`)
    expect(STORE_KNOWLEDGE).toContain(`Envío express: ${cop(EXPRESS_SHIPPING_COST)}`)
  })

  it("formatea los precios con puntos de miles", () => {
    expect(cop(STANDARD_SHIPPING_THRESHOLD)).toBe("$299.900")
  })

  it("incluye las políticas confirmadas por One Star", () => {
    for (const texto of ["30 días calendario", "10 días calendario", "5 días hábiles", "Pago contra entrega: por ahora no", "Pasaje Los Agustinos"]) {
      expect(STORE_KNOWLEDGE).toContain(texto)
    }
  })

  it("no deja datos pendientes de confirmar", () => {
    expect(STORE_KNOWLEDGE).not.toMatch(/por confirmar/i)
  })

  it("usa el contacto de Configuración cuando existe", () => {
    const text = buildStoreKnowledge(undefined, undefined, { email: "hola@onestar.co", whatsapp: "+573001112233" })
    expect(text).toContain("hola@onestar.co")
    expect(text).toContain("+573001112233")
    expect(text).not.toContain("313 762 0554")
  })

  it("sin WhatsApp en Configuración no inventa uno: nunca usa el número de un local", () => {
    expect(STORE_KNOWLEDGE).not.toContain("313 762 0554")
    expect(STORE_KNOWLEDGE).toContain("escribe al correo contacto@tiendaonestar.com, con su número de pedido")
    expect(STORE_KNOWLEDGE).toContain("que escriba al correo contacto@tiendaonestar.com")
  })

  it("con WhatsApp en Configuración lo da como único canal de WhatsApp", () => {
    const text = buildStoreKnowledge(undefined, undefined, { email: "hola@onestar.co", whatsapp: "+573001112233" })
    expect(text).toContain("al WhatsApp +573001112233")
    expect(text).toContain("Una asesora atiende por WhatsApp (+573001112233)")
    expect(text).toMatch(/nunca el de un local/)
  })

  it("solo menciona las pasarelas encendidas", () => {
    const text = buildStoreKnowledge(undefined, undefined, undefined, { epayco: false, mercadopago: true, addi: false })
    expect(text).toContain("Pasarelas disponibles: Mercado Pago.")
    expect(text).not.toContain("ePayco")
    expect(text).not.toContain("Addi")
  })

  it("por defecto menciona las tres pasarelas", () => {
    expect(STORE_KNOWLEDGE).toContain("Pasarelas disponibles: ePayco, Mercado Pago, Addi.")
  })

  it("explica cómo rastrear un pedido sin inventar estados", () => {
    expect(STORE_KNOWLEDGE).toContain("/rastrear-pedido")
    expect(STORE_KNOWLEDGE).toMatch(/nunca inventes un estado/i)
  })

  it("con el express apagado no lo ofrece ni dice su precio", () => {
    const text = buildStoreKnowledge(undefined, undefined, undefined, undefined, { standard: true, express: false })
    expect(text).not.toContain(`Envío express: ${cop(EXPRESS_SHIPPING_COST)}`)
    expect(text).toContain("Envío express: por ahora no está disponible")
    expect(text).toContain(`Envío estándar: ${cop(STANDARD_SHIPPING_COST)}`)
  })
})
