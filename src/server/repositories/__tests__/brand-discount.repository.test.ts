import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const { productFindMany, productUpdateMany, brandFindMany } = vi.hoisted(() => ({
  productFindMany: vi.fn(),
  productUpdateMany: vi.fn(),
  brandFindMany: vi.fn(),
}))

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    product: { findMany: productFindMany, updateMany: productUpdateMany },
    brand: { findMany: brandFindMany },
  },
}))

import {
  clearProductsSale,
  findExistingBrandIds,
  findPublishedProductsByBrands,
  setProductsSalePrice,
} from "../brand-discount.repository"

beforeEach(() => {
  vi.clearAllMocks()
  productFindMany.mockResolvedValue([{ id: "p1", basePrice: 100000 }])
  productUpdateMany.mockResolvedValue({ count: 1 })
  brandFindMany.mockResolvedValue([{ id: "vans" }])
})

describe("findPublishedProductsByBrands", () => {
  it("solo trae productos publicados de esas marcas, con su precio", async () => {
    await findPublishedProductsByBrands(["vans", "hoka"])

    expect(productFindMany).toHaveBeenCalledWith({
      where: { isPublished: true, brandId: { in: ["vans", "hoka"] } },
      select: { id: true, basePrice: true, isOnSale: true, salePrice: true },
    })
  })

  it("sin marcas no consulta nada", async () => {
    await expect(findPublishedProductsByBrands([])).resolves.toEqual([])
    expect(productFindMany).not.toHaveBeenCalled()
  })
})

describe("findExistingBrandIds", () => {
  it("devuelve solo las marcas activas que existen", async () => {
    await expect(findExistingBrandIds(["vans", "fantasma"])).resolves.toEqual(["vans"])
    expect(brandFindMany).toHaveBeenCalledWith({
      where: { id: { in: ["vans", "fantasma"] }, isActive: true },
      select: { id: true },
    })
  })
})

describe("setProductsSalePrice", () => {
  it("marca la oferta y guarda el precio con descuento", async () => {
    await expect(setProductsSalePrice(["p1", "p2"], 404700)).resolves.toBe(1)
    expect(productUpdateMany).toHaveBeenCalledWith({
      where: { id: { in: ["p1", "p2"] } },
      data: { isOnSale: true, salePrice: 404700 },
    })
  })

  it("sin productos no escribe", async () => {
    await expect(setProductsSalePrice([], 1000)).resolves.toBe(0)
    expect(productUpdateMany).not.toHaveBeenCalled()
  })
})

describe("clearProductsSale", () => {
  it("borra el precio de oferta y apaga la bandera", async () => {
    await expect(clearProductsSale(["p1"])).resolves.toBe(1)
    expect(productUpdateMany).toHaveBeenCalledWith({
      where: { id: { in: ["p1"] } },
      data: { isOnSale: false, salePrice: null },
    })
  })

  it("sin productos no escribe", async () => {
    await expect(clearProductsSale([])).resolves.toBe(0)
    expect(productUpdateMany).not.toHaveBeenCalled()
  })
})
