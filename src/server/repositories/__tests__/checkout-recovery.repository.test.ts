import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const findMany = vi.fn()
const count = vi.fn()

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    order: {
      findMany: (...args: unknown[]) => findMany(...args),
      count: (...args: unknown[]) => count(...args),
    },
  },
}))

const { countUnpaidOrdersSince, findApprovedOrderContactsSince, findUnpaidOrdersSince } = await import(
  "../checkout-recovery.repository"
)

const SINCE = new Date("2026-12-03T12:00:00.000Z")

beforeEach(() => {
  findMany.mockReset().mockResolvedValue([])
  count.mockReset().mockResolvedValue(0)
})

describe("findUnpaidOrdersSince", () => {
  it("trae todo lo que no tiene pago aprobado, del más reciente al más viejo, con tope", async () => {
    await findUnpaidOrdersSince(SINCE, 200)

    expect(findMany).toHaveBeenCalledTimes(1)
    const args = findMany.mock.calls[0][0]
    expect(args.where).toEqual({ paymentStatus: { not: "APPROVED" }, createdAt: { gte: SINCE } })
    expect(args.orderBy).toEqual({ createdAt: "desc" })
    expect(args.take).toBe(200)
    expect(args.select).toMatchObject({
      customerName: true,
      customerPhone: true,
      attributionUtmCampaign: true,
      attributionUtmTerm: true,
      attributionUtmContent: true,
      items: expect.any(Object),
    })
    // No trae lo que la página no necesita (documento, dirección).
    expect(args.select).not.toHaveProperty("customerDocument")
    expect(args.select).not.toHaveProperty("shippingAddress")
  })
})

describe("countUnpaidOrdersSince", () => {
  it("cuenta con el mismo filtro", async () => {
    count.mockResolvedValue(37)

    await expect(countUnpaidOrdersSince(SINCE)).resolves.toBe(37)
    expect(count).toHaveBeenCalledWith({
      where: { paymentStatus: { not: "APPROVED" }, createdAt: { gte: SINCE } },
    })
  })
})

describe("findApprovedOrderContactsSince", () => {
  it("solo pide teléfono, correo y fecha de los pedidos pagados", async () => {
    await findApprovedOrderContactsSince(SINCE)

    expect(findMany).toHaveBeenCalledWith({
      where: { paymentStatus: "APPROVED", createdAt: { gte: SINCE } },
      select: { createdAt: true, customerPhone: true, customerEmail: true },
    })
  })
})
