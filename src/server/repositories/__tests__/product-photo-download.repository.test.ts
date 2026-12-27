import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const m = vi.hoisted(() => ({ brandFindMany: vi.fn(), productFindMany: vi.fn() }))

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    brand: { findMany: m.brandFindMany },
    product: { findMany: m.productFindMany },
  },
}))

import {
  findBrandsWithPublishedPhotos,
  findPublishedProductsWithPhotos,
} from "../product-photo-download.repository"

const PUBLISHED_WITH_PHOTOS = { isPublished: true, images: { some: {} } }

beforeEach(() => vi.clearAllMocks())

describe("product-photo-download.repository", () => {
  it("lista solo marcas con productos publicados con fotos y cuenta solo esos productos", async () => {
    m.brandFindMany.mockResolvedValue([])

    await findBrandsWithPublishedPhotos()

    expect(m.brandFindMany).toHaveBeenCalledWith({
      where: { products: { some: PUBLISHED_WITH_PHOTOS } },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        _count: { select: { products: { where: PUBLISHED_WITH_PHOTOS } } },
      },
    })
  })

  it("trae los productos publicados con fotos de todas las marcas, con las fotos en el orden de la tienda", async () => {
    m.productFindMany.mockResolvedValue([])

    await findPublishedProductsWithPhotos()

    expect(m.productFindMany).toHaveBeenCalledWith({
      where: PUBLISHED_WITH_PHOTOS,
      orderBy: [{ brand: { name: "asc" } }, { name: "asc" }],
      select: {
        slug: true,
        name: true,
        brand: { select: { name: true } },
        images: { orderBy: { position: "asc" }, select: { url: true } },
      },
    })
  })

  it("con una marca, filtra por su id", async () => {
    m.productFindMany.mockResolvedValue([])

    await findPublishedProductsWithPhotos("brand-nb")

    expect(m.productFindMany.mock.calls[0][0].where).toEqual({ ...PUBLISHED_WITH_PHOTOS, brandId: "brand-nb" })
  })
})
