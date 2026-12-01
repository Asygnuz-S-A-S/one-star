import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const { webVisitorFindUnique, orderUpdateMany } = vi.hoisted(() => ({
  webVisitorFindUnique: vi.fn(),
  orderUpdateMany: vi.fn(),
}))

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    webVisitor: { findUnique: webVisitorFindUnique },
    order: { updateMany: orderUpdateMany, findUnique: vi.fn(), create: vi.fn(), findMany: vi.fn() },
    variant: { updateMany: vi.fn(), update: vi.fn() },
    orderItem: { findMany: vi.fn() },
    $transaction: vi.fn(),
  },
}))

import { findVisitorAttribution } from "../attribution.repository"
import { claimMetaMessagingEvent } from "../order.repository"

beforeEach(() => {
  vi.clearAllMocks()
  webVisitorFindUnique.mockResolvedValue(null)
  orderUpdateMany.mockResolvedValue({ count: 1 })
})

describe("findVisitorAttribution", () => {
  it("busca por anonId y trae solo los campos de origen", async () => {
    await findVisitorAttribution("anon-1")

    expect(webVisitorFindUnique).toHaveBeenCalledWith({
      where: { anonId: "anon-1" },
      select: {
        id: true,
        utmId: true,
        metaFbc: true,
        utmSource: true,
        utmMedium: true,
        utmCampaign: true,
        utmContent: true,
        utmTerm: true,
      },
    })
  })
})

describe("claimMetaMessagingEvent", () => {
  it("solo gana si el pedido todavía no tenía la marca", async () => {
    await expect(claimMetaMessagingEvent("order-1")).resolves.toBe(true)

    const call = orderUpdateMany.mock.calls[0][0]
    // La condición es la guarda: sin `metaMessagingEventAt: null` dos
    // notificaciones simultáneas de la pasarela mandarían el evento dos veces.
    expect(call.where).toEqual({ id: "order-1", metaMessagingEventAt: null })
    expect(call.data.metaMessagingEventAt).toBeInstanceOf(Date)
  })

  it("pierde cuando otra llamada ya la tomó", async () => {
    orderUpdateMany.mockResolvedValue({ count: 0 })

    await expect(claimMetaMessagingEvent("order-1")).resolves.toBe(false)
  })
})
