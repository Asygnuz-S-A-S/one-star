import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const m = vi.hoisted(() => ({
  productFindFirst: vi.fn(),
  productFindMany: vi.fn(),
  variantFindFirst: vi.fn(),
  orderFindMany: vi.fn(),
}))

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    product: { findFirst: m.productFindFirst, findMany: m.productFindMany },
    variant: { findFirst: m.variantFindFirst },
    order: { findMany: m.orderFindMany },
  },
}))

import {
  findOrdersForAssistant,
  findProductForStockCheck,
  findPublishedProductNames,
  findPublishedVariantForCheckout,
} from "../assistant.repository"

beforeEach(() => vi.clearAllMocks())

describe("assistant.repository", () => {
  describe("findProductForStockCheck", () => {
    it("busca primero por el código del enlace sin importar mayúsculas", async () => {
      m.productFindFirst.mockResolvedValue({ id: "p1" })

      await expect(findProductForStockCheck(" vn000ehsemh ")).resolves.toEqual({ id: "p1" })
      expect(m.productFindFirst.mock.calls[0][0].where).toEqual({
        slug: { equals: "vn000ehsemh", mode: "insensitive" },
        isPublished: true,
      })
      expect(m.variantFindFirst).not.toHaveBeenCalled()
    })

    it("después por SKU de variante", async () => {
      m.productFindFirst.mockResolvedValue(null)
      m.variantFindFirst.mockResolvedValue({ product: { id: "p2" } })

      await expect(findProductForStockCheck("A15967C_7.5")).resolves.toEqual({ id: "p2" })
      expect(m.productFindMany).not.toHaveBeenCalled()
    })

    it("por nombre solo devuelve el producto si hay uno", async () => {
      m.productFindFirst.mockResolvedValue(null)
      m.variantFindFirst.mockResolvedValue(null)
      m.productFindMany.mockResolvedValue([{ id: "p3" }])

      await expect(findProductForStockCheck("chuck 70 cafe")).resolves.toEqual({ id: "p3" })
      expect(m.productFindMany.mock.calls[0][0]).toMatchObject({ take: 2 })
    })

    it("con varios productos parecidos por nombre no adivina", async () => {
      m.productFindFirst.mockResolvedValue(null)
      m.variantFindFirst.mockResolvedValue(null)
      m.productFindMany.mockResolvedValue([{ id: "negro" }, { id: "cafe" }])

      await expect(findProductForStockCheck("chuck 70")).resolves.toBeNull()
    })

    it("con texto vacío no consulta", async () => {
      await expect(findProductForStockCheck("   ")).resolves.toBeNull()
      expect(m.productFindFirst).not.toHaveBeenCalled()
    })
  })

  it("findPublishedProductNames devuelve nombres de productos publicados y sus marcas", async () => {
    m.productFindMany.mockResolvedValue([
      { name: "TENIS VANS OLD SKOOL", brand: { name: "Vans" } },
      { name: "GORRA SIN MARCA", brand: null },
    ])

    await expect(findPublishedProductNames()).resolves.toEqual(["TENIS VANS OLD SKOOL", "Vans", "GORRA SIN MARCA"])
    expect(m.productFindMany.mock.calls[0][0].where).toEqual({ isPublished: true })
  })

  it("findPublishedVariantForCheckout solo busca variantes de productos publicados", async () => {
    await expect(findPublishedVariantForCheckout("  ")).resolves.toBeNull()
    m.variantFindFirst.mockResolvedValue({ id: "v1" })
    await expect(findPublishedVariantForCheckout(" v1 ")).resolves.toEqual({ id: "v1" })
    expect(m.variantFindFirst.mock.calls[0][0].where).toEqual({ id: "v1", product: { isPublished: true } })
  })

  it("findOrdersForAssistant busca por cédula, deja fuera cancelados viejos y trae máximo 10", async () => {
    m.orderFindMany.mockResolvedValue([])
    await findOrdersForAssistant("1053000000")
    const args = m.orderFindMany.mock.calls[0][0]
    expect(args.where.OR).toContainEqual({ customerDocument: "1053000000" })
    expect(args.where.NOT.AND[0]).toEqual({ status: "CANCELLED" })
    expect(args.take).toBe(10)
  })
})
