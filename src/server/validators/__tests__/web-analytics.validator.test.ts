import { describe, expect, it } from "vitest"
import {
  isExplicitEventPayload,
  trackEventSchema,
  trackHitSchema,
} from "../web-analytics.validator"

describe("trackEventSchema", () => {
  it("acepta add_to_cart con talla, precio, cantidad y origen", () => {
    const parsed = trackEventSchema.safeParse({
      event: "add_to_cart",
      path: "/productos/vans-old-skool",
      data: {
        productSlug: "vans-old-skool",
        productId: "cm1abc",
        size: "40",
        color: "Negro",
        price: 289000,
        quantity: 1,
        source: "ficha",
      },
    })

    expect(parsed.success).toBe(true)
  })

  it("rechaza campos de más: no se cuela nada que no sepamos que es seguro guardar", () => {
    const parsed = trackEventSchema.safeParse({
      event: "order_created",
      path: "/checkout",
      data: { orderId: "cmorder1", total: 289000, email: "cliente@correo.com" },
    })

    expect(parsed.success).toBe(false)
  })

  it("el slug de producto debe tener formato de slug, no texto libre", () => {
    const line = (productSlug: string) =>
      trackEventSchema.safeParse({ event: "add_to_cart", path: "/x", data: { productSlug, quantity: 1 } }).success

    expect(line("vans-old-skool")).toBe(true)
    expect(line("tarjeta-regalo-100000")).toBe(true)
    expect(line("")).toBe(false)
    expect(line("Vans Old Skool")).toBe(false)
    expect(line("cliente@correo.com")).toBe(false)
    expect(line("-vans")).toBe(false)
    expect(line("a".repeat(201))).toBe(false)
  })

  it("rechaza un evento desconocido", () => {
    expect(trackEventSchema.safeParse({ event: "login", path: "/", data: {} }).success).toBe(false)
  })

  it("rechaza ids con caracteres raros y cantidades fuera de rango", () => {
    expect(
      trackEventSchema.safeParse({
        event: "payment_opened",
        path: "/checkout",
        data: { orderId: "<script>", provider: "epayco" },
      }).success,
    ).toBe(false)
    expect(
      trackEventSchema.safeParse({
        event: "remove_from_cart",
        path: "/carrito",
        data: { productSlug: "x", quantity: 0 },
      }).success,
    ).toBe(false)
  })

  it("solo acepta motivos de error y estados de pago de la lista", () => {
    expect(
      trackEventSchema.safeParse({
        event: "payment_error",
        path: "/checkout",
        data: { provider: "epayco", reason: "lo_que_sea" },
      }).success,
    ).toBe(false)
    expect(
      trackEventSchema.safeParse({
        event: "payment_returned",
        path: "/checkout/success",
        data: { status: "approved", orderId: "cmorder1" },
      }).success,
    ).toBe(true)
  })

  it("limpia el detalle del error de correos y números largos", () => {
    const parsed = trackEventSchema.parse({
      event: "payment_error",
      path: "/checkout",
      data: {
        orderId: "cmorder1",
        provider: "epayco",
        reason: "open_failed",
        detail: "TypeError: fallo para cliente@correo.com con tarjeta 4111 1111 1111 1111",
      },
    })

    expect(parsed.event).toBe("payment_error")
    if (parsed.event !== "payment_error") throw new Error("tipo inesperado")
    expect(parsed.data.detail).toBe("TypeError: fallo para [correo] con tarjeta [número]")
  })

  it("begin_checkout lleva número de productos y valor", () => {
    expect(
      trackEventSchema.safeParse({ event: "begin_checkout", path: "/checkout", data: { items: 2, value: 500000 } })
        .success,
    ).toBe(true)
    expect(
      trackEventSchema.safeParse({ event: "begin_checkout", path: "/checkout", data: { items: 2, value: -1 } })
        .success,
    ).toBe(false)
  })
})

describe("isExplicitEventPayload", () => {
  it("distingue un evento explícito de una vista", () => {
    expect(isExplicitEventPayload({ event: "add_to_cart" })).toBe(true)
    expect(isExplicitEventPayload({ path: "/" })).toBe(false)
    expect(isExplicitEventPayload(null)).toBe(false)
    expect(isExplicitEventPayload("texto")).toBe(false)
  })

  it("una vista sigue validando con su propio esquema", () => {
    expect(trackHitSchema.safeParse({ path: "/productos", query: "talla=40" }).success).toBe(true)
  })
})
