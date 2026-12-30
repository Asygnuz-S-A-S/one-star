import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const m = vi.hoisted(() => ({
  findMany: vi.fn(),
  findUnique: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  del: vi.fn(),
  productFindMany: vi.fn(),
}))

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    sizeGuide: { findMany: m.findMany, findUnique: m.findUnique, create: m.create, update: m.update, delete: m.del },
    product: { findMany: m.productFindMany },
  },
}))

import {
  createSizeGuideRecord,
  deleteSizeGuideRecord,
  findActiveSizeGuides,
  findManySizeGuides,
  findProductsByCodes,
  findSizeGuideById,
  updateSizeGuideRecord,
} from "../size-guide.repository"

beforeEach(() => vi.clearAllMocks())

describe("size-guide.repository", () => {
  it("lista todas con su marca, activas primero", async () => {
    m.findMany.mockResolvedValue([])
    await findManySizeGuides()
    expect(m.findMany.mock.calls[0][0]).toMatchObject({
      include: { brand: { select: { id: true, name: true } } },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
    })
  })

  it("las activas son solo isActive, la más reciente primero", async () => {
    m.findMany.mockResolvedValue([])
    await findActiveSizeGuides()
    expect(m.findMany.mock.calls[0][0]).toMatchObject({ where: { isActive: true }, orderBy: { updatedAt: "desc" } })
  })

  it("crea, busca, actualiza y elimina por id", async () => {
    m.create.mockResolvedValue({ id: "g1" })
    m.findUnique.mockResolvedValue({ id: "g1" })
    m.update.mockResolvedValue({ id: "g1" })
    m.del.mockResolvedValue({ id: "g1" })

    await createSizeGuideRecord({ name: "x", imageUrl: "/a.png", references: ["A1"] })
    await findSizeGuideById("g1")
    await updateSizeGuideRecord("g1", { name: "y" })
    await deleteSizeGuideRecord("g1")

    expect(m.create.mock.calls[0][0].data.references).toEqual(["A1"])
    expect(m.findUnique.mock.calls[0][0].where).toEqual({ id: "g1" })
    expect(m.update.mock.calls[0][0]).toMatchObject({ where: { id: "g1" }, data: { name: "y" } })
    expect(m.del.mock.calls[0][0]).toEqual({ where: { id: "g1" } })
  })

  it("busca productos por código de producto o por SKU de variante", async () => {
    m.productFindMany.mockResolvedValue([])
    await findProductsByCodes(["A16123C"])
    const where = m.productFindMany.mock.calls[0][0].where
    expect(where.OR).toEqual([
      { slug: { equals: "A16123C", mode: "insensitive" } },
      { variants: { some: { sku: { startsWith: "A16123C_", mode: "insensitive" } } } },
    ])
  })

  it("sin códigos no consulta", async () => {
    await expect(findProductsByCodes([])).resolves.toEqual([])
    expect(m.productFindMany).not.toHaveBeenCalled()
  })
})
