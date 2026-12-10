import "server-only"
import {
  appendProductImagesRecord,
  findProductsForPhotosByReferences,
  removeProductImagesRecord,
  reorderProductImagesRecord,
  type ProductPhotoTarget,
} from "../repositories/product.repository"
import {
  AddProductPhotosInputSchema,
  LookupProductReferencesInputSchema,
  RemoveProductPhotosInputSchema,
  ReorderProductPhotosInputSchema,
  type AddProductPhotosInput,
  type LookupProductReferencesInput,
  type RemoveProductPhotosInput,
  type ReorderProductPhotosInput,
} from "../validators/product-photos.validator"

/**
 * Fotos de catálogo por referencia (SKU base).
 *
 * Caso de uso: llega una colección nueva desde el ERP con stock pero sin fotos, y la tienda no
 * publica productos sin foto. Con esto las fotos ya editadas se cargan por referencia y el
 * producto se publica solo si tiene stock web. También permite reordenar la galería y quitar
 * fotos del producto (el archivo sigue en la biblioteca). No toca precios, variantes ni stock,
 * y no despublica nada: un producto publicado nunca queda sin fotos.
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

/** Igual que pickProduct, pero con los errores en lenguaje claro para las escrituras. */
async function resolveProduct(reference: string): Promise<ProductPhotoTarget> {
  const match = pickProduct(reference, await findProductsForPhotosByReferences([reference]))
  if (match === "ambigua") {
    throw new Error(`La referencia ${reference} corresponde a varios productos. Usa la referencia completa.`)
  }
  if (!match) throw new Error(`No hay ningún producto con la referencia ${reference}.`)
  return match
}

/** Colores distintos de las tallas (sin importar mayúsculas), con la primera grafía vista y cuántas tallas tiene. */
function variantColors(product: ProductPhotoTarget): Array<{ color: string; tallas: number }> {
  const byKey = new Map<string, { color: string; tallas: number }>()
  for (const variant of product.variants) {
    const color = variant.color?.trim()
    if (!color) continue
    const key = color.toLowerCase()
    const entry = byKey.get(key)
    if (entry) entry.tallas++
    else byKey.set(key, { color, tallas: 1 })
  }
  return [...byKey.values()]
}

/**
 * Color de las fotos nuevas: el pedido (si es uno de los colores del producto) o el color con más
 * tallas (en empate, el primero). null solo si ninguna talla tiene color.
 */
function resolvePhotoColor(product: ProductPhotoTarget, requested: string | undefined): string | null {
  const colors = variantColors(product)
  if (requested) {
    const found = colors.find((c) => c.color.toLowerCase() === requested.trim().toLowerCase())
    if (!found) {
      const disponibles = colors.length > 0 ? colors.map((c) => c.color).join(", ") : "ninguno"
      throw new Error(`El color ${requested} no es de este producto. Colores disponibles: ${disponibles}.`)
    }
    return found.color
  }
  let best: { color: string; tallas: number } | null = null
  for (const entry of colors) if (!best || entry.tallas > best.tallas) best = entry
  return best?.color ?? null
}

/** Imágenes del producto en orden de galería. */
function sortedImages(product: ProductPhotoTarget) {
  return [...product.images].sort((a, b) => a.position - b.position)
}

/** Busca cada URL en la galería; si alguna no es del producto, falla diciendo cuáles. */
function imagesByUrl(product: ProductPhotoTarget, urls: string[]) {
  const byUrl = new Map(product.images.map((image) => [image.url, image]))
  const ajenas = urls.filter((url) => !byUrl.has(url))
  if (ajenas.length > 0) {
    throw new Error(`Estas fotos no son del producto ${product.slug}: ${ajenas.join(", ")}`)
  }
  return [...new Set(urls)].map((url) => byUrl.get(url)!)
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
  /** Color asignado a las fotos nuevas (null si el producto no tiene colores). */
  color: string | null
  /** Por qué quedó o no publicado, en lenguaje claro. */
  estado: string
}

export async function addProductPhotosByReference(input: AddProductPhotosInput): Promise<AddProductPhotosResult> {
  const data = AddProductPhotosInputSchema.parse(input)
  const match = await resolveProduct(data.referencia)
  const color = resolvePhotoColor(match, data.color)

  const existing = new Set(match.images.map((image) => image.url))
  const uniqueNew = [...new Set(data.fotos)].filter((url) => !existing.has(url))
  const nextPosition = match.images.reduce((max, image) => Math.max(max, image.position + 1), 0)
  const totalFotos = match.images.length + uniqueNew.length
  const stock = webStock(match)
  const shouldPublish = data.publicar && !match.isPublished && totalFotos > 0 && stock > 0

  await appendProductImagesRecord(
    match.id,
    uniqueNew.map((url, index) => ({ url, alt: match.name, position: nextPosition + index, color })),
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
    color,
    estado,
  }
}

export interface ProductPhotosOrderResult {
  referencia: string
  slug: string
  /** URLs de la galería en el orden final; la primera es la principal. */
  fotos: string[]
}

/**
 * Cambia el orden de la galería. Las fotos enviadas quedan primero, en ese orden; las demás
 * siguen después en su orden actual. Para cambiar solo la principal basta mandar esa URL.
 */
export async function reorderProductPhotosByReference(
  input: ReorderProductPhotosInput
): Promise<ProductPhotosOrderResult> {
  const data = ReorderProductPhotosInputSchema.parse(input)
  const match = await resolveProduct(data.referencia)
  const first = imagesByUrl(match, data.fotos)
  const firstIds = new Set(first.map((image) => image.id))
  const ordered = [...first, ...sortedImages(match).filter((image) => !firstIds.has(image.id))]

  await reorderProductImagesRecord(match.id, ordered.map((image) => image.id))

  return { referencia: data.referencia, slug: match.slug, fotos: ordered.map((image) => image.url) }
}

export interface RemoveProductPhotosResult extends ProductPhotosOrderResult {
  quitadas: number
}

/**
 * Quita fotos de la galería del producto (el archivo sigue en la biblioteca). Un producto
 * publicado nunca queda sin fotos.
 */
export async function removeProductPhotosByReference(
  input: RemoveProductPhotosInput
): Promise<RemoveProductPhotosResult> {
  const data = RemoveProductPhotosInputSchema.parse(input)
  const match = await resolveProduct(data.referencia)
  const toRemove = imagesByUrl(match, data.fotos)
  const removeIds = new Set(toRemove.map((image) => image.id))
  const remaining = sortedImages(match).filter((image) => !removeIds.has(image.id))

  if (match.isPublished && remaining.length === 0) {
    throw new Error("El producto está publicado: debe quedar con al menos una foto.")
  }

  await removeProductImagesRecord(
    match.id,
    [...removeIds],
    remaining.map((image) => image.id)
  )

  return {
    referencia: data.referencia,
    slug: match.slug,
    quitadas: toRemove.length,
    fotos: remaining.map((image) => image.url),
  }
}
