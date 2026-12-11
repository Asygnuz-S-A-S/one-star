import { describe, expect, it } from "vitest"
import {
  FUNNEL_EVENTS,
  FUNNEL_EVENT_TYPE,
  PAYMENT_ERROR_LABELS,
  PAYMENT_ERROR_REASONS,
  cartLineEventData,
  scrubErrorDetail,
} from "../funnel-events"

describe("FUNNEL_EVENT_TYPE", () => {
  it("cada evento explícito tiene su tipo de WebEvent", () => {
    for (const event of FUNNEL_EVENTS) expect(FUNNEL_EVENT_TYPE[event]).toMatch(/^[A-Z_]+$/)
    expect(FUNNEL_EVENT_TYPE.add_to_cart).toBe("ADD_TO_CART")
    expect(FUNNEL_EVENT_TYPE.payment_returned).toBe("PAYMENT_RETURNED")
  })

  it("todos los motivos de error tienen etiqueta en español", () => {
    for (const reason of PAYMENT_ERROR_REASONS) expect(PAYMENT_ERROR_LABELS[reason]).toBeTruthy()
  })
})

describe("cartLineEventData", () => {
  it("toma lo necesario del ítem del carrito, sin nombre ni imagen", () => {
    const data = cartLineEventData(
      {
        slug: "vans-old-skool",
        productId: "cm1",
        size: "40",
        color: "Negro",
        price: 289000,
        // Campos del carrito que no se miden.
        ...({ name: "Vans", imageUrl: "/x.jpg" } as object),
      },
      2,
      "ficha",
    )

    expect(data).toEqual({
      productSlug: "vans-old-skool",
      productId: "cm1",
      size: "40",
      color: "Negro",
      price: 289000,
      quantity: 2,
      source: "ficha",
    })
  })

  it("omite lo vacío y redondea la cantidad a al menos 1", () => {
    expect(cartLineEventData({ slug: "x", price: Number.NaN }, 0)).toEqual({ productSlug: "x", quantity: 1 })
    expect(cartLineEventData({ slug: "x" }, 2.6).quantity).toBe(3)
  })
})

describe("scrubErrorDetail", () => {
  it("quita correos y números largos y recorta", () => {
    expect(scrubErrorDetail("falló para ana@correo.com tel 300 123 4567")).toBe(
      "falló para [correo] tel [número]",
    )
    expect(scrubErrorDetail("x".repeat(300))).toHaveLength(120)
  })

  it("acepta errores y descarta lo que no es texto", () => {
    expect(scrubErrorDetail(new TypeError("boom"))).toBe("TypeError: boom")
    expect(scrubErrorDetail({ algo: 1 })).toBeUndefined()
    expect(scrubErrorDetail("   ")).toBeUndefined()
    expect(scrubErrorDetail(undefined)).toBeUndefined()
  })

  it("deja pasar números cortos (códigos de error)", () => {
    expect(scrubErrorDetail("HTTP 503")).toBe("HTTP 503")
  })
})
