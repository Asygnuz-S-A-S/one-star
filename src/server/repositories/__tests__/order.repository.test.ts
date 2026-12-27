import { describe, expect, it, vi, beforeEach } from "vitest"

vi.mock("server-only", () => ({}))

const {
  orderFindUnique,
  orderFindUniqueOrThrow,
  orderUpdate,
  orderUpdateMany,
  variantUpdateMany,
  levelFindMany,
  levelUpdate,
  itemFindMany,
  itemUpdate,
  transaction,
} = vi.hoisted(() => ({
  orderFindUnique: vi.fn(),
  orderFindUniqueOrThrow: vi.fn(),
  orderUpdate: vi.fn(),
  orderUpdateMany: vi.fn(),
  variantUpdateMany: vi.fn(),
  levelFindMany: vi.fn(),
  levelUpdate: vi.fn(),
  itemFindMany: vi.fn(),
  itemUpdate: vi.fn(),
  transaction: vi.fn(),
}))

const tx = {
  order: {
    findUnique: orderFindUnique,
    findUniqueOrThrow: orderFindUniqueOrThrow,
    update: orderUpdate,
    updateMany: orderUpdateMany,
  },
  variant: { updateMany: variantUpdateMany },
  inventoryLevel: { findMany: levelFindMany, update: levelUpdate },
  orderItem: { findMany: itemFindMany, update: itemUpdate },
}

vi.mock("@/server/db/prisma", () => ({
  prisma: { $transaction: transaction },
}))

import { markOrderPaidWithStock } from "../order.repository"

const pendingOrder = {
  id: "order-1",
  status: "PENDING",
  items: [{ variantId: "variant-a", quantity: 2 }],
}

describe("markOrderPaidWithStock", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    transaction.mockImplementation((fn: (client: typeof tx) => unknown) => fn(tx))
    orderFindUnique.mockResolvedValue(pendingOrder)
    orderFindUniqueOrThrow.mockResolvedValue({ id: "order-1", status: "PAID" })
    orderUpdateMany.mockImplementation(async (args: { where: { stockReserved?: boolean } }) =>
      ({ count: args.where.stockReserved ? 0 : 1 }))
    variantUpdateMany.mockResolvedValue({ count: 1 })
    levelFindMany.mockResolvedValue([])
    levelUpdate.mockResolvedValue({})
  })

  it("con stock reservado por el checkout no descuenta otra vez, solo el desglose por sede", async () => {
    orderUpdateMany.mockResolvedValue({ count: 1 })
    levelFindMany.mockResolvedValue([{ id: "level-centro", stock: 4 }])

    await markOrderPaidWithStock("order-1")

    expect(orderUpdateMany).toHaveBeenCalledWith({
      where: { id: "order-1", stockReserved: true },
      data: { stockReserved: false },
    })
    expect(variantUpdateMany).not.toHaveBeenCalled()
    expect(levelUpdate).toHaveBeenCalledWith({ where: { id: "level-centro" }, data: { stock: { decrement: 2 } } })
  })

  it("pago de una reserva sin respaldo: el faltante pasa a otra reserva de la talla y no toca el stock", async () => {
    orderUpdateMany.mockResolvedValue({ count: 1 })
    orderFindUnique.mockResolvedValue({
      ...pendingOrder,
      items: [{ variantId: "variant-a", quantity: 1, unbackedQuantity: 1 }],
    })
    itemFindMany.mockResolvedValue([
      { id: "line-otro", quantity: 1, unbackedQuantity: 0, order: { createdAt: new Date("2026-12-24T10:00:00Z") } },
    ])

    await markOrderPaidWithStock("order-1")

    expect(itemFindMany).toHaveBeenCalledWith({
      where: { variantId: "variant-a", orderId: { not: "order-1" }, order: { stockReserved: true } },
      select: { id: true, quantity: true, unbackedQuantity: true, order: { select: { createdAt: true } } },
    })
    expect(itemUpdate).toHaveBeenCalledWith({ where: { id: "line-otro" }, data: { unbackedQuantity: 1 } })
    expect(variantUpdateMany).not.toHaveBeenCalled()
  })

  it("pago de una reserva sin respaldo y sin otras reservas: no falla, no descuenta y lo deja en el log", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    orderUpdateMany.mockResolvedValue({ count: 1 })
    orderFindUnique.mockResolvedValue({
      ...pendingOrder,
      items: [{ variantId: "variant-a", quantity: 1, unbackedQuantity: 1 }],
    })
    itemFindMany.mockResolvedValue([])

    await expect(markOrderPaidWithStock("order-1")).resolves.toEqual({ id: "order-1", status: "PAID" })

    expect(variantUpdateMany).not.toHaveBeenCalled()
    expect(itemUpdate).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("revisar a mano"))
    errorSpy.mockRestore()
  })

  it("reclama la transición a PAID condicionada al estado previo", async () => {
    await markOrderPaidWithStock("order-1")

    expect(orderUpdateMany).toHaveBeenCalledWith({
      where: { id: "order-1", status: { not: "PAID" } },
      data: { status: "PAID", paymentStatus: "APPROVED", paidAt: expect.any(Date) },
    })
  })

  it("descuenta stock condicionado a que alcancen las existencias", async () => {
    await markOrderPaidWithStock("order-1")

    expect(variantUpdateMany).toHaveBeenCalledWith({
      where: { id: "variant-a", stock: { gte: 2 } },
      data: { stock: { decrement: 2 } },
    })
  })

  it("reparte la venta entre las sedes con más existencias", async () => {
    levelFindMany.mockResolvedValue([
      { id: "level-fundadores", stock: 1 },
      { id: "level-centro", stock: 4 },
    ])

    await markOrderPaidWithStock("order-1")

    expect(levelFindMany).toHaveBeenCalledWith({
      where: { variantId: "variant-a", storeLocationId: { not: null }, stock: { gt: 0 } },
      orderBy: { stock: "desc" },
      select: { id: true, stock: true },
    })
    expect(levelUpdate.mock.calls).toEqual([
      [{ where: { id: "level-fundadores" }, data: { stock: { decrement: 1 } } }],
      [{ where: { id: "level-centro" }, data: { stock: { decrement: 1 } } }],
    ])
  })

  it("no toca el desglose por sede cuando el stock total es insuficiente", async () => {
    variantUpdateMany.mockResolvedValue({ count: 0 })

    await expect(markOrderPaidWithStock("order-1")).rejects.toThrow(/Stock insuficiente/)
    expect(levelFindMany).not.toHaveBeenCalled()
  })

  it("no descuenta stock cuando otra entrega ya reclamó el pedido", async () => {
    // Reintento concurrente del webhook: el pedido se leyó como PENDING pero al
    // reclamarlo ya estaba PAID, así que no debe volver a descontar existencias.
    orderUpdateMany.mockResolvedValue({ count: 0 })

    await markOrderPaidWithStock("order-1")

    expect(variantUpdateMany).not.toHaveBeenCalled()
    expect(levelUpdate).not.toHaveBeenCalled()
  })

  it("falla sin descontar cuando el stock es insuficiente", async () => {
    variantUpdateMany.mockResolvedValue({ count: 0 })

    await expect(markOrderPaidWithStock("order-1")).rejects.toThrow(/Stock insuficiente/)
  })

  it("es idempotente si el pedido ya estaba pagado", async () => {
    orderFindUnique.mockResolvedValue({ ...pendingOrder, status: "PAID" })

    await markOrderPaidWithStock("order-1")

    expect(orderUpdateMany).not.toHaveBeenCalled()
    expect(variantUpdateMany).not.toHaveBeenCalled()
  })

  it("actualiza solo el tracking de un pedido ya pagado", async () => {
    orderFindUnique.mockResolvedValue({ ...pendingOrder, status: "PAID" })

    await markOrderPaidWithStock("order-1", "TRACK-9")

    expect(orderUpdate).toHaveBeenCalledWith({
      where: { id: "order-1" },
      data: { trackingNumber: "TRACK-9" },
    })
    expect(variantUpdateMany).not.toHaveBeenCalled()
  })

  it("lanza si el pedido no existe", async () => {
    orderFindUnique.mockResolvedValue(null)

    await expect(markOrderPaidWithStock("order-x")).rejects.toThrow(/Pedido no encontrado/)
  })
})

describe("markOrderPaidWithStock — estado del pago", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    transaction.mockImplementation((fn: (client: typeof tx) => unknown) => fn(tx))
    orderFindUnique.mockResolvedValue(pendingOrder)
    orderFindUniqueOrThrow.mockResolvedValue({ id: "order-1", status: "PAID" })
    orderUpdateMany.mockResolvedValue({ count: 1 })
    variantUpdateMany.mockResolvedValue({ count: 1 })
    levelFindMany.mockResolvedValue([])
  })

  it("registra el pago como APPROVED con la fecha al reclamar PAID", async () => {
    await markOrderPaidWithStock("order-1")

    expect(orderUpdateMany).toHaveBeenCalledWith({
      where: { id: "order-1", status: { not: "PAID" } },
      data: expect.objectContaining({
        status: "PAID",
        paymentStatus: "APPROVED",
        paidAt: expect.any(Date),
      }),
    })
  })
})
