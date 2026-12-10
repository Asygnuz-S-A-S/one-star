import "server-only"
import {
  appendProductImagesRecord,
  findProductsForPhotosByReferences,
  type ProductPhotoTarget,
} from "../repositories/product.repository"
import {
  AddProductPhotosInputSchema,
  LookupProductReferencesInputSchema,
  type AddProductPhotosInput,
  type LookupProductReferencesInput,
} from "../validators/product-photos.validator"

/**
 * Fotos de catálogo por referencia (SKU base).
 *
 * Caso de uso: llega una colección nueva desde el ERP con stock pero sin fotos, y la tienda no
 * publica productos sin foto. Con esto las fotos ya editadas se cargan por referencia y el
 * producto se publica solo si tiene stock web. Nunca borra fotos, no toca precios, variantes
 * ni stock, y no despublica nada.
 */

function webStock(product: ProductPhotoTarget): number {
  return product.variants.reduce((sum, variant) => sum + Math.max(variant.stock, 0), 0)
}

/** Prefiere el producto cuyo slug es la referencia. Si no lo hay y la referencia cae en varios, es ambigua. */
function pickProduct(reference: string, candidates: ProductPhotoTarget[]): ProductPhotoTarget | "ambigua" | null {
  const ref = reference.toLowerCase()
  const bySlug = candidates.find((p) => p.slug.toLowerCase() === ref)
  if (bySlug) return bySlug
  const byVariant = candidates.filter((p) =>
    p.variants.some((v) => {
      const sku = v.sku.toLowerCase()
      return sku === ref || sku.startsWith(`${ref}_`)
    })
  )
  if (byVariant.length === 1) return byVariant[0]
  return byVariant.length > 1 ? "ambigua" : null
}

export interface ProductReferenceStatus {
  referencia: string
  encontrado: boolean
  ambigua?: boolean
  id?: string
  nombre?: string
  slug?: string
  publicado?: boolean
  stockWeb?: number
  fotos?: number
}

export async function lookupProductsByReference(
  input: LookupProductReferencesInput
): Promise<ProductReferenceStatus[]> {
  const { referencias } = LookupProductReferencesInputSchema.parse(input)
  const candidates = await findProductsForPhotosByReferences(referencias)
  return referencias.map((referencia) => {
    const match = pickProduct(referencia, candidates)
    if (match === "ambigua") return { referencia, encontrado: false, ambigua: true }
    if (!match) return { referencia, encontrado: false }
    return {
      referencia,
      encontrado: true,
      id: match.id,
      nombre: match.name,
      slug: match.slug,
      publicado: match.isPublished,
      stockWeb: webStock(match),
      fotos: match.images.length,
    }
  })
}

export interface AddProductPhotosResult {
  referencia: string
  id: string
  nombre: string
  slug: string
  fotosAgregadas: number
  fotosRepetidas: number
  totalFotos: number
  stockWeb: number
  publicado: boolean
  /** Por qué quedó o no publicado, en lenguaje claro. */
  estado: string
}

export async function addProductPhotosByReference(input: AddProductPhotosInput): Promise<AddProductPhotosResult> {
  const data = AddProductPhotosInputSchema.parse(input)
  const match = pickProduct(data.referencia, await findProductsForPhotosByReferences([data.referencia]))
  if (match === "ambigua") {
    throw new Error(`La referencia ${data.referencia} corresponde a varios productos. Usa la referencia completa.`)
  }
  if (!match) throw new Error(`No hay ningún producto con la referencia ${data.referencia}.`)

  const existing = new Set(match.images.map((image) => image.url))
  const uniqueNew = [...new Set(data.fotos)].filter((url) => !existing.has(url))
  const nextPosition = match.images.reduce((max, image) => Math.max(max, image.position + 1), 0)
  const totalFotos = match.images.length + uniqueNew.length
  const stock = webStock(match)
  const shouldPublish = data.publicar && !match.isPublished && totalFotos > 0 && stock > 0

  await appendProductImagesRecord(
    match.id,
    uniqueNew.map((url, index) => ({ url, alt: match.name, position: nextPosition + index })),
    shouldPublish
  )

  const publicado = match.isPublished || shouldPublish
  const estado = match.isPublished
    ? "Ya estaba publicado."
    : shouldPublish
      ? "Publicado."
      : !data.publicar
        ? "Sin publicar (no se pidió publicar)."
        : "Sin publicar: no tiene stock web."

  return {
    referencia: data.referencia,
    id: match.id,
    nombre: match.name,
    slug: match.slug,
    fotosAgregadas: uniqueNew.length,
    fotosRepetidas: data.fotos.length - uniqueNew.length,
    totalFotos,
    stockWeb: stock,
    publicado,
    estado,
  }
}
