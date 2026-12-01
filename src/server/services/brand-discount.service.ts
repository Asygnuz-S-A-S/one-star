import "server-only"

import {
  clearProductsSale,
  findExistingBrandIds,
  findPublishedProductsByBrands,
  setProductsSalePrice,
} from "@/server/repositories/brand-discount.repository"
import {
  SetBrandDiscountInputSchema,
  type SetBrandDiscountInput,
} from "@/server/validators/brand-discount.validator"

/** Los precios de la tienda se manejan en pesos redondos: nada de $404.685. */
const REDONDEO = 100

export interface SetBrandDiscountResult {
  porcentaje: number
  marcas: number
  productos: number
  actualizados: number
  /** Productos que se dejaron igual porque ya tenían un descuento mayor. */
  conMayorDescuento?: number
  ejemplo: { precio: number; oferta: number } | null
}

/**
 * Precio de oferta a la centena más cercana, nunca por encima del precio normal
 * ni por debajo de una centena.
 */
export function calcularPrecioOferta(precio: number, porcentaje: number): number {
  const crudo = precio * (1 - porcentaje / 100)
  const redondeado = Math.round(crudo / REDONDEO) * REDONDEO
  return Math.min(precio, Math.max(REDONDEO, redondeado))
}

/**
 * Deja todos los productos publicados de unas marcas con el mismo descuento, calculado
 * siempre sobre el precio normal: volver a correrlo con el mismo porcentaje no encadena
 * descuentos. `porcentaje: 0` quita la oferta.
 */
export async function setBrandDiscount(input: SetBrandDiscountInput): Promise<SetBrandDiscountResult> {
  const data = SetBrandDiscountInputSchema.parse(input)

  const brandIds = await findExistingBrandIds(data.marcaIds)
  if (brandIds.length !== new Set(data.marcaIds).size) {
    throw new Error("Alguna marca indicada no existe o está inactiva.")
  }

  const productos = await findPublishedProductsByBrands(brandIds)
  if (productos.length === 0) {
    throw new Error("Esas marcas no tienen productos publicados.")
  }

  if (data.porcentaje === 0) {
    const actualizados = await clearProductsSale(productos.map((p) => p.id))
    return {
      porcentaje: 0,
      marcas: brandIds.length,
      productos: productos.length,
      actualizados,
      ejemplo: null,
    }
  }

  // Varios productos comparten precio, así que se agrupan y se escribe una vez por precio.
  const porOferta = new Map<number, string[]>()
  let conMayorDescuento = 0
  let ejemplo: { precio: number; oferta: number } | null = null
  for (const producto of productos) {
    const precio = Number(producto.basePrice)
    if (!Number.isFinite(precio) || precio <= 0) continue
    const oferta = calcularPrecioOferta(precio, data.porcentaje)
    const ofertaActual =
      producto.isOnSale && producto.salePrice !== null && producto.salePrice !== undefined
        ? Number(producto.salePrice)
        : null
    if (data.respetarMayorDescuento && ofertaActual !== null && ofertaActual > 0 && ofertaActual < oferta) {
      conMayorDescuento++
      continue
    }
    porOferta.set(oferta, [...(porOferta.get(oferta) ?? []), producto.id])
    if (!ejemplo) ejemplo = { precio, oferta }
  }

  let actualizados = 0
  for (const [oferta, ids] of porOferta) {
    actualizados += await setProductsSalePrice(ids, oferta)
  }

  return {
    porcentaje: data.porcentaje,
    marcas: brandIds.length,
    productos: productos.length,
    actualizados,
    conMayorDescuento,
    ejemplo,
  }
}
