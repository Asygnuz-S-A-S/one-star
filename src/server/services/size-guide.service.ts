import "server-only"
import {
  createSizeGuideRecord,
  deleteSizeGuideRecord,
  findActiveSizeGuides,
  findManySizeGuides,
  findProductsByCodes,
  findSizeGuideById,
  updateSizeGuideRecord,
  type SizeGuideWithBrand,
} from "../repositories/size-guide.repository"
import type { SizeGuideInput } from "../validators/size-guide.validator"
import { matchesReferences, normalizeReference, referenceVariants } from "@/lib/size-guide-match"
import { parseSku } from "@/lib/sku"

/** Lo que ven la ficha del producto y el bot. */
export interface PublicSizeGuide {
  name: string
  imageUrl: string
  note: string | null
  chartText: string | null
}

export interface SizeGuideDTO extends PublicSizeGuide {
  id: string
  brandId: string | null
  brandName: string | null
  references: string[]
  isActive: boolean
  updatedAt: string
  /** Referencias que no corresponden a ningún producto del catálogo (para corregirlas). */
  unmatchedReferences: string[]
}

/** Datos mínimos de un producto para buscar su guía. */
export interface ProductCodes {
  slug: string
  variants?: ReadonlyArray<{ sku?: string | null }>
}

function toPublic(guide: SizeGuideWithBrand): PublicSizeGuide {
  return { name: guide.name, imageUrl: guide.imageUrl, note: guide.note, chartText: guide.chartText }
}

/** Códigos con los que se reconoce un producto: su slug y el SKU base de cada variante. */
export function productCodes(product: ProductCodes): string[] {
  const codes = new Set<string>([product.slug])
  for (const variant of product.variants ?? []) {
    if (variant.sku) codes.add(parseSku(variant.sku).baseSku)
  }
  return [...codes]
}

/** Guías para el admin, con las referencias que no existen en el catálogo. */
export async function getSizeGuidesForAdmin(): Promise<SizeGuideDTO[]> {
  const guides = await findManySizeGuides()
  const allCodes = [...new Set(guides.flatMap((g) => g.references.flatMap(referenceVariants)))]
  const products = await findProductsByCodes(allCodes)
  const known = new Set(products.flatMap((p) => productCodes(p).map(normalizeReference)))

  return guides.map((guide) => ({
    id: guide.id,
    ...toPublic(guide),
    brandId: guide.brandId,
    brandName: guide.brand?.name ?? null,
    references: guide.references,
    isActive: guide.isActive,
    updatedAt: guide.updatedAt.toISOString(),
    unmatchedReferences: guide.references.filter((ref) => !referenceVariants(ref).some((code) => known.has(code))),
  }))
}

/**
 * Una referencia no puede estar en dos guías activas: la ficha y el bot no sabrían cuál mostrar.
 */
async function assertNoOverlap(input: SizeGuideInput, ignoreId?: string): Promise<void> {
  if (!input.isActive) return
  const others = (await findActiveSizeGuides()).filter((g) => g.id !== ignoreId)
  for (const ref of input.references) {
    const clash = others.find((g) => matchesReferences(referenceVariants(ref), g.references))
    if (clash) throw new Error(`La referencia ${ref} ya está en la guía "${clash.name}". Quítala de una de las dos.`)
  }
}

export async function createSizeGuide(input: SizeGuideInput): Promise<void> {
  await assertNoOverlap(input)
  await createSizeGuideRecord({
    name: input.name,
    brandId: input.brandId,
    imageUrl: input.imageUrl,
    chartText: input.chartText,
    note: input.note,
    references: input.references,
    isActive: input.isActive,
  })
}

export async function updateSizeGuide(id: string, input: SizeGuideInput): Promise<void> {
  const current = await findSizeGuideById(id)
  if (!current) throw new Error("La guía no existe.")
  await assertNoOverlap(input, id)
  await updateSizeGuideRecord(id, {
    name: input.name,
    brandId: input.brandId,
    imageUrl: input.imageUrl,
    chartText: input.chartText,
    note: input.note,
    references: input.references,
    isActive: input.isActive,
  })
}

export async function deleteSizeGuide(id: string): Promise<void> {
  const current = await findSizeGuideById(id)
  if (!current) throw new Error("La guía no existe.")
  await deleteSizeGuideRecord(id)
}

/** Guías activas, para buscar varias veces sin repetir la consulta. */
export async function getActiveSizeGuides(): Promise<SizeGuideWithBrand[]> {
  try {
    return await findActiveSizeGuides()
  } catch (error) {
    // Sin guías especiales la ficha muestra la de la marca: nunca se rompe la página por esto.
    console.error("[size-guide] no se pudieron leer las guías", error)
    return []
  }
}

/** La guía propia del producto, o null si usa la de su marca. */
export function pickSizeGuide(product: ProductCodes, guides: readonly SizeGuideWithBrand[]): PublicSizeGuide | null {
  if (guides.length === 0) return null
  const codes = productCodes(product)
  const guide = guides.find((g) => matchesReferences(codes, g.references))
  return guide ? toPublic(guide) : null
}

export async function getSizeGuideForProduct(product: ProductCodes): Promise<PublicSizeGuide | null> {
  return pickSizeGuide(product, await getActiveSizeGuides())
}
