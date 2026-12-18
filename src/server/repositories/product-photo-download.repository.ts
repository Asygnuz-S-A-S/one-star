import "server-only"
import type { Prisma } from "@prisma/client"
import { prisma } from "../db/prisma"

/** Lo que se ve en la web: productos publicados que tienen al menos una foto. */
const PUBLISHED_WITH_PHOTOS: Prisma.ProductWhereInput = { isPublished: true, images: { some: {} } }

/** Marcas con productos publicados con fotos y cuántos son, para el selector de la descarga. */
export async function findBrandsWithPublishedPhotos() {
  return prisma.brand.findMany({
    where: { products: { some: PUBLISHED_WITH_PHOTOS } },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      _count: { select: { products: { where: PUBLISHED_WITH_PHOTOS } } },
    },
  })
}

/** Productos publicados con sus fotos en el orden de la tienda; con `brandId`, solo los de esa marca. */
export async function findPublishedProductsWithPhotos(brandId?: string) {
  return prisma.product.findMany({
    where: brandId ? { ...PUBLISHED_WITH_PHOTOS, brandId } : PUBLISHED_WITH_PHOTOS,
    orderBy: [{ brand: { name: "asc" } }, { name: "asc" }],
    select: {
      slug: true,
      name: true,
      brand: { select: { name: true } },
      images: { orderBy: { position: "asc" }, select: { url: true } },
    },
  })
}
