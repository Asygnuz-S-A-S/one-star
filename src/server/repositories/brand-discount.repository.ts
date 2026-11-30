import "server-only"
import { prisma } from "../db/prisma"

export interface BrandProductPrice {
  id: string
  basePrice: unknown
  isOnSale?: boolean
  salePrice?: unknown
}

/** Productos publicados de unas marcas, con su precio normal (el de referencia del descuento). */
export async function findPublishedProductsByBrands(brandIds: string[]): Promise<BrandProductPrice[]> {
  if (brandIds.length === 0) return []
  return prisma.product.findMany({
    where: { isPublished: true, brandId: { in: brandIds } },
    select: { id: true, basePrice: true, isOnSale: true, salePrice: true },
  })
}

/** Marcas activas que existen entre las indicadas. */
export async function findExistingBrandIds(brandIds: string[]): Promise<string[]> {
  if (brandIds.length === 0) return []
  const rows = await prisma.brand.findMany({
    where: { id: { in: brandIds }, isActive: true },
    select: { id: true },
  })
  return rows.map((row) => row.id)
}

/** Pone el mismo precio de oferta a un grupo de productos. */
export async function setProductsSalePrice(productIds: string[], salePrice: number): Promise<number> {
  if (productIds.length === 0) return 0
  const result = await prisma.product.updateMany({
    where: { id: { in: productIds } },
    data: { isOnSale: true, salePrice },
  })
  return result.count
}

/** Quita la oferta: vuelve al precio lleno. */
export async function clearProductsSale(productIds: string[]): Promise<number> {
  if (productIds.length === 0) return 0
  const result = await prisma.product.updateMany({
    where: { id: { in: productIds } },
    data: { isOnSale: false, salePrice: null },
  })
  return result.count
}
