import "server-only"
import { prisma } from "../db/prisma"

/** Productos con todo lo necesario para exportar el catálogo en el formato del importador. */
export async function findProductsForCatalogExport() {
  return prisma.product.findMany({
    orderBy: [{ name: "asc" }],
    select: {
      name: true,
      gender: true,
      basePrice: true,
      isOnSale: true,
      salePrice: true,
      isPublished: true,
      brand: { select: { name: true } },
      category: { select: { name: true } },
      variants: {
        orderBy: { sku: "asc" },
        select: {
          sku: true,
          size: true,
          color: true,
          stock: true,
          inventory: { select: { storeLocationId: true, stock: true } },
        },
      },
    },
  })
}

/** Tiendas físicas activas (sin la bodega web), para las columnas de stock por sede. */
export async function findPhysicalStoresForExport() {
  return prisma.storeLocation.findMany({
    where: { isActive: true, isWebWarehouse: false },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  })
}
