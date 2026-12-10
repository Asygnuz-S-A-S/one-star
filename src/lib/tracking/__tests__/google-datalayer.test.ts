import { afterEach, describe, expect, it } from "vitest"
import { buildGoogleEcommercePayload, pushGoogleEcommerceEvent } from "../google-datalayer"
import { buildMetaCommerceParams, trackMetaEvent } from "../meta-pixel"

type Browser = { dataLayer?: unknown[]; setInterval: unknown; clearInterval: unknown }

function givenBrowser(cookie: string): Browser {
  // setInterval/clearInterval: el píxel de Meta encola y revisa si fbq ya cargó.
  const win: Browser = { setInterval, clearInterval }
  ;(globalThis as Record<string, unknown>).document = { cookie }
  ;(globalThis as Record<string, unknown>).window = win
  return win
}

afterEach(async () => {
  const { clearPendingMetaEvents } = await import("../meta-pixel")
  clearPendingMetaEvents()
  delete (globalThis as Record<string, unknown>).window
  delete (globalThis as Record<string, unknown>).document
})

describe("buildGoogleEcommercePayload", () => {
  it("traduce cada evento de Meta a su evento de comercio de GA4", () => {
    expect(buildGoogleEcommercePayload("ViewContent", { content_ids: ["p1"] })?.event).toBe("view_item")
    expect(buildGoogleEcommercePayload("AddToCart", { content_ids: ["p1"] })?.event).toBe("add_to_cart")
    expect(buildGoogleEcommercePayload("InitiateCheckout", { content_ids: ["p1"] })?.event).toBe("begin_checkout")
    expect(buildGoogleEcommercePayload("Purchase", { content_ids: ["p1"] })?.event).toBe("purchase")
    expect(buildGoogleEcommercePayload("PageView", {})).toBeNull()
  })

  it("la compra lleva valor, moneda, productos y el id del pedido como transaction_id", () => {
    const params = buildMetaCommerceParams([
      { productId: "p1", quantity: 2, price: 150_000 },
      { productId: "p2", quantity: 1, price: 99_900 },
    ])
    const payload = buildGoogleEcommercePayload("Purchase", params, { eventId: "order_123" })

    expect(payload).toEqual({
      event: "purchase",
      ecommerce: {
        currency: "COP",
        value: 399_900,
        transaction_id: "order_123",
        items: [
          { item_id: "p1", price: 150_000, quantity: 2 },
          { item_id: "p2", price: 99_900, quantity: 1 },
        ],
      },
    })
  })

  it("en eventos de un producto incluye nombre y categoría", () => {
    const payload = buildGoogleEcommercePayload("ViewContent", {
      content_ids: ["p1"],
      content_name: "Tenis Vans Old Skool",
      content_category: "Lifestyle",
      value: 329_900,
      currency: "COP",
    })
    expect(payload?.ecommerce.items).toEqual([
      { item_id: "p1", item_name: "Tenis Vans Old Skool", item_category: "Lifestyle", quantity: 1 },
    ])
    expect(payload?.ecommerce.transaction_id).toBeUndefined()
  })
})

describe("pushGoogleEcommerceEvent", () => {
  it("con consentimiento limpia ecommerce y escribe el evento en el dataLayer", () => {
    const win = givenBrowser("onestar_cookie_consent=accepted")
    expect(pushGoogleEcommerceEvent("AddToCart", { content_ids: ["p1"], value: 100, currency: "COP" })).toBe(true)
    expect(win.dataLayer?.[0]).toEqual({ ecommerce: null })
    expect(win.dataLayer?.[1]).toMatchObject({ event: "add_to_cart", ecommerce: { value: 100 } })
  })

  it("sin consentimiento no escribe nada", () => {
    const win = givenBrowser("onestar_cookie_consent=rejected")
    expect(pushGoogleEcommerceEvent("Purchase", { content_ids: ["p1"] }, { eventId: "o1" })).toBe(false)
    expect(win.dataLayer).toBeUndefined()
  })

  it("trackMetaEvent también lo manda a Google aunque el píxel de Meta no esté cargado", () => {
    const win = givenBrowser("onestar_cookie_consent=accepted")
    trackMetaEvent("Purchase", buildMetaCommerceParams([{ productId: "p1", quantity: 1, price: 50 }]), { eventId: "o9" })
    expect(win.dataLayer?.[1]).toMatchObject({ event: "purchase", ecommerce: { transaction_id: "o9", value: 50 } })
  })
})
