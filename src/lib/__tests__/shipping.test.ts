import { describe, expect, it } from "vitest"

import {
  EXPRESS_SHIPPING_COST,
  STANDARD_SHIPPING_COST,
  STANDARD_SHIPPING_THRESHOLD,
  getAdvertisedFreeThreshold,
  getQuotedHomeDelivery,
  getShippingCost,
  normalizeShippingMethodSwitches,
  resolveShippingMethod,
} from "@/lib/shipping"

describe("getShippingCost", () => {
  it("cobra el estándar por debajo del umbral y lo regala desde el umbral", () => {
    expect(getShippingCost("standard", STANDARD_SHIPPING_THRESHOLD - 1)).toBe(STANDARD_SHIPPING_COST)
    expect(getShippingCost("standard", STANDARD_SHIPPING_THRESHOLD)).toBe(0)
  })

  it("el express siempre se cobra", () => {
    expect(getShippingCost("express", STANDARD_SHIPPING_THRESHOLD * 2)).toBe(EXPRESS_SHIPPING_COST)
  })

  it("usa las tarifas que lleguen en vez de las de respaldo", () => {
    const rates = { freeThreshold: 100_000, standardCost: 9_000, expressCost: 18_000 }
    expect(getShippingCost("standard", 99_999, { rates })).toBe(9_000)
    expect(getShippingCost("standard", 100_000, { rates })).toBe(0)
    expect(getShippingCost("express", 500_000, { rates })).toBe(18_000)
  })

  it("un pedido solo digital nunca paga envío, sea cual sea el método", () => {
    expect(getShippingCost("standard", 50_000, { digitalOnly: true })).toBe(0)
    expect(getShippingCost("express", 50_000, { digitalOnly: true })).toBe(0)
  })
})

describe("resolveShippingMethod", () => {
  const expressOff = { standard: true, express: false }

  it("deja el método elegido si está encendido", () => {
    expect(resolveShippingMethod("standard", expressOff)).toBe("standard")
    expect(resolveShippingMethod("express", { standard: true, express: true })).toBe("express")
  })

  it("si el express está apagado (por ejemplo en un borrador guardado) pasa al estándar", () => {
    expect(resolveShippingMethod("express", expressOff)).toBe("standard")
  })

  it("si el estándar está apagado pasa al express", () => {
    expect(resolveShippingMethod("standard", { standard: false, express: true })).toBe("express")
  })

  it("recoger en tienda no depende de los interruptores", () => {
    expect(resolveShippingMethod("pickup", { standard: false, express: false })).toBe("pickup")
  })
})

describe("lo que se promete antes del checkout", () => {
  const rates = { freeThreshold: 299_900, standardCost: 14_900, expressCost: 25_000 }

  it("con el estándar encendido se cotiza el estándar y se anuncia el envío gratis", () => {
    expect(getQuotedHomeDelivery({ standard: true, express: false })).toBe("standard")
    expect(getAdvertisedFreeThreshold(rates, { standard: true, express: true })).toBe(299_900)
  })

  it("con el estándar apagado se cotiza el express y no hay envío gratis que anunciar", () => {
    expect(getQuotedHomeDelivery({ standard: false, express: true })).toBe("express")
    expect(getAdvertisedFreeThreshold(rates, { standard: false, express: true })).toBeNull()
  })

  it("los dos apagados (una edición directa en la base) se tratan como los dos encendidos", () => {
    expect(normalizeShippingMethodSwitches({ standard: false, express: false })).toEqual({ standard: true, express: true })
    expect(normalizeShippingMethodSwitches({ standard: true, express: false })).toEqual({ standard: true, express: false })
  })
})
