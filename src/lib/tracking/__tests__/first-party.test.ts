import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TRACK_ENDPOINT, postTrackPayload, trackFirstPartyEvent } from "../first-party"

let sendBeacon: ReturnType<typeof vi.fn>
let fetchMock: ReturnType<typeof vi.fn>

function givenPage(pathname: string) {
  vi.stubGlobal("window", { location: { pathname } })
}

async function sentBody(): Promise<unknown> {
  const blob = sendBeacon.mock.calls[0][1] as Blob
  return JSON.parse(await blob.text())
}

beforeEach(() => {
  sendBeacon = vi.fn().mockReturnValue(true)
  fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
  vi.stubGlobal("navigator", { sendBeacon })
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("trackFirstPartyEvent", () => {
  it("manda el evento con la ruta actual a /api/track", async () => {
    givenPage("/productos/vans-old-skool")

    const sent = trackFirstPartyEvent("add_to_cart", { productSlug: "vans-old-skool", size: "40", quantity: 1 })

    expect(sent).toBe(true)
    expect(sendBeacon).toHaveBeenCalledWith(TRACK_ENDPOINT, expect.any(Blob))
    await expect(sentBody()).resolves.toEqual({
      event: "add_to_cart",
      path: "/productos/vans-old-skool",
      data: { productSlug: "vans-old-skool", size: "40", quantity: 1 },
    })
  })

  it("no mide en el admin", () => {
    givenPage("/admin/pedidos")

    expect(trackFirstPartyEvent("begin_checkout", { items: 1, value: 1 })).toBe(false)
    expect(sendBeacon).not.toHaveBeenCalled()
  })

  it("fuera del navegador no hace nada", () => {
    expect(trackFirstPartyEvent("begin_checkout", { items: 1, value: 1 })).toBe(false)
    expect(sendBeacon).not.toHaveBeenCalled()
  })

  it("no depende del consentimiento de cookies (no lleva datos personales)", () => {
    givenPage("/checkout")
    vi.stubGlobal("document", { cookie: "onestar_cookie_consent=rejected" })

    expect(trackFirstPartyEvent("payment_opened", { orderId: "cm1", provider: "epayco" })).toBe(true)
  })
})

describe("postTrackPayload", () => {
  it("usa fetch con keepalive si sendBeacon no pudo encolar", () => {
    sendBeacon.mockReturnValue(false)

    expect(postTrackPayload("{}")).toBe(true)
    expect(fetchMock).toHaveBeenCalledWith(
      TRACK_ENDPOINT,
      expect.objectContaining({ method: "POST", body: "{}", keepalive: true }),
    )
  })

  it("nunca lanza", () => {
    vi.stubGlobal("navigator", {
      sendBeacon: () => {
        throw new Error("boom")
      },
    })

    expect(postTrackPayload("{}")).toBe(false)
  })
})
