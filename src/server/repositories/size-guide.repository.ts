import "server-only"
import { prisma } from "../db/prisma"
import type { Prisma } from "@prisma/client"

const guideInclude = { brand: { select: { id: true, name: true } } } as const

export type SizeGuideWithBrand = Prisma.SizeGuideGetPayload<{ include: typeof guideInclude }>

export async function findManySizeGuides(): Promise<SizeGuideWithBrand[]> {
  return prisma.sizeGuide.findMany({ include: guideInclude, orderBy: [{ isActive: "desc" }, { name: "asc" }] })
}

export async function findActiveSizeGuides(): Promise<SizeGuideWithBrand[]> {
  return prisma.sizeGuide.findMany({ where: { isActive: true }, include: guideInclude, orderBy: { updatedAt: "desc" } })
}

export async function findSizeGuideById(id: string): Promise<SizeGuideWithBrand | null> {
  return prisma.sizeGuide.findUnique({ where: { id }, include: guideInclude })
}

export async function createSizeGuideRecord(data: Prisma.SizeGuideUncheckedCreateInput): Promise<SizeGuideWithBrand> {
  return prisma.sizeGuide.create({ data, include: guideInclude })
}

export async function updateSizeGuideRecord(
  id: string,
  data: Prisma.SizeGuideUncheckedUpdateInput
): Promise<SizeGuideWithBrand> {
  return prisma.sizeGuide.update({ where: { id }, data, include: guideInclude })
}

export async function deleteSizeGuideRecord(id: string): Promise<void> {
  await prisma.sizeGuide.delete({ where: { id } })
}

/**
 * Productos cuyo código (slug) o SKU de variante corresponde a alguno de los códigos dados.
 * Sirve para avisar en el admin qué referencias no existen en el catálogo.
 */
export async function findProductsByCodes(codes: readonly string[]) {
  if (codes.length === 0) return []
  return prisma.product.findMany({
    where: {
      OR: codes.flatMap((code) => [
        { slug: { equals: code, mode: "insensitive" as const } },
        { variants: { some: { sku: { startsWith: `${code}_`, mode: "insensitive" as const } } } },
      ]),
    },
    select: { slug: true, name: true, isPublished: true, variants: { select: { sku: true } } },
    take: 500,
  })
}
