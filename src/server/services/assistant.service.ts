import "server-only"

import { getProducts, type AppProductFilter } from "./product.service"
import { createShortLink } from "./lead.service"
import {
  findProductForStockCheck,
  findPublishedVariantForCheckout,
  findOrdersForAssistant,
  findPublishedProductNames,
} from "../repositories/assistant.repository"
import {
  type AssistantCheckoutLinkInput,
  type AssistantProductsQuery,
  type AssistantStockQuery,
  type AssistantOrderQuery,
  normalizeDigits,
  normalizePhone10,
  normalizeSearchText,
} from "../validators/assistant.validator"
import { getShippingTrackingAdapter } from "../shipping/tracking"
import type { TrackingEvent } from "../shipping/tracking"
import { buildWhatsAppImageUrl } from "@/lib/seo/product-seo"
import { getActiveSizeGuides, pickSizeGuide, type PublicSizeGuide } from "./size-guide.service"
import { applySearchAliases } from "@/lib/search-aliases"
import { buildVocabulary, correctQueryTypos } from "@/lib/search-typos"

/** Otro color publicado y con stock del mismo modelo (misma familia de color). */
export interface AssistantOtherColorDTO {
  color: string
  name: string
  /**
   * Precio vigente de ESTE color (puede tener un descuento distinto al del producto principal).
   * Sin estos campos el bot le ponía a un color el precio de otro (70s café a $419.000 en vez de
   * $300.300). Solo aparecen si se conoce el precio.
   */
  price?: number
  originalPrice?: number | null
  salePrice?: number | null
  sizesAvailable: string[]
  url: string
  imageUrl: string
  whatsappImageUrl: string
}

export interface AssistantProductDTO {
  name: string
  brand: string
  category: string
  gender: string
  color: string
  price: number
  originalPrice: number | null
  salePrice: number | null
  currency: string
  sizesAvailable: string[]
  inStock: boolean
  url: string
  imageUrl: string
  /** Foto lista para enviarla como imagen de WhatsApp (nítida, sin el recorte de la vista previa). */
  whatsappImageUrl: string
  /**
   * Los otros colores del mismo modelo que se pueden ofrecer. Si el cliente pidió talla,
   * solo los colores que tienen esa talla disponible.
   */
  otherColors: AssistantOtherColorDTO[]
  /**
   * Guía de tallas propia de esta referencia (calza distinto al resto de la marca). Si viene,
   * el asistente usa esta tabla y no la de la marca. Solo aparece cuando existe.
   */
  sizeGuide?: AssistantSizeGuideDTO
}

/** Guía de tallas propia de una referencia, para el asistente. */
export interface AssistantSizeGuideDTO {
  name: string
  /** Tabla en texto (p. ej. "US | COL | CM" por línea), si el equipo la escribió. */
  chart: string | null
  note: string | null
  imageUrl: string
}

function toAssistantSizeGuide(guide: PublicSizeGuide | null): { sizeGuide?: AssistantSizeGuideDTO } {
  if (!guide) return {}
  return { sizeGuide: { name: guide.name, chart: guide.chartText, note: guide.note, imageUrl: guide.imageUrl } }
}

export interface AssistantProductsResponse {
  total: number
  products: AssistantProductDTO[]
  /**
   * Si la búsqueda exacta no encontró nada y se repitió con menos palabras, el texto que sí dio resultados.
   * El asistente debe presentar esos productos como parecidos, no como lo que el cliente pidió.
   */
  relaxedQuery?: string
  /**
   * Si en la talla pedida no había nada y se repitió la búsqueda sin talla, la talla que no hay.
   * Los productos traen en sizesAvailable las tallas que sí tienen stock.
   */
  sizeNotAvailable?: string
  note?: string
}

/** Máximo de búsquedas extra cuando la exacta no encuentra nada. */
const MAX_RELAXED_SEARCHES = 3

export interface AssistantStockResponse {
  product: string
  size: string
  available: boolean
  lowStock: boolean
  price: number
  currency: string
  url: string
  sizesAvailable?: string[]
  whatsappImageUrl?: string
  /** Otros colores del mismo modelo con la talla pedida disponible (solo si hay alguno). */
  otherColors?: AssistantOtherColorDTO[]
  sizeGuide?: AssistantSizeGuideDTO
}

/** Lo mínimo de un producto de la familia de color para ofrecerlo como otro color. */
type MoneyLike = number | { toNumber(): number } | null | undefined

interface ColorSiblingLike {
  id: string
  slug: string
  name: string
  basePrice?: MoneyLike
  isOnSale?: boolean | null
  salePrice?: MoneyLike
  isPublished?: boolean | null
  availableOnline?: boolean | null
  variants: { size: string; color: string | null; stock: number | null }[]
  images: { url: string }[]
}

function toMoney(value: MoneyLike): number | null {
  if (value === null || value === undefined) return null
  const n = typeof value === "number" ? value : value.toNumber()
  return Number.isFinite(n) ? n : null
}

/** Precio vigente con la misma regla del producto principal: si hay descuento, manda salePrice. */
function siblingPrice(sibling: ColorSiblingLike): Pick<AssistantOtherColorDTO, "price" | "originalPrice" | "salePrice"> {
  const base = toMoney(sibling.basePrice)
  if (base === null) return {}
  const sale = toMoney(sibling.salePrice)
  const hasSale = Boolean(sibling.isOnSale && sale && sale > 0)
  return { price: hasSale ? (sale as number) : base, originalPrice: hasSale ? base : null, salePrice: hasSale ? sale : null }
}

function productUrl(baseUrl: string, slug: string): string {
  return `${baseUrl.replace(/\/$/, "")}/productos/${slug}`
}

function sameSize(a: string, b: string): boolean {
  const norm = (s: string) => s.trim().replace(",", ".").toLowerCase()
  return norm(a) === norm(b)
}

function whatsappImage(url: string | undefined): string {
  return url ? buildWhatsAppImageUrl(url) : ""
}

/**
 * Convierte los productos de la misma familia de color en colores para ofrecer:
 * publicados, vendibles en línea y con stock (en la talla pedida, si la hay).
 */
function mapOtherColors(
  siblings: ColorSiblingLike[],
  selfId: string,
  baseUrl: string,
  size?: string
): AssistantOtherColorDTO[] {
  const result: AssistantOtherColorDTO[] = []
  for (const sibling of siblings) {
    if (sibling.id === selfId || sibling.isPublished === false || sibling.availableOnline === false) continue
    const inStock = sibling.variants.filter((v) => (v.stock ?? 0) > 0)
    if (inStock.length === 0) continue
    if (size && !inStock.some((v) => sameSize(v.size, size))) continue
    const imageUrl = sibling.images[0]?.url || ""
    result.push({
      color: inStock[0].color || "",
      name: sibling.name,
      ...siblingPrice(sibling),
      sizesAvailable: Array.from(new Set(inStock.map((v) => v.size))),
      url: productUrl(baseUrl, sibling.slug),
      imageUrl,
      whatsappImageUrl: whatsappImage(imageUrl),
    })
  }
  return result
}

export interface AssistantOrderDTO {
  number: string
  createdAt: string
  status: string
  items: string
  carrier: string | null
  trackingNumber: string | null
  tracking: TrackingEvent | null
  trackingUrl: string | null
  eta: string | null
}

export interface AssistantOrdersResponse {
  orders: AssistantOrderDTO[]
}

/**
 * Traduce el estado interno del pedido al lenguaje claro esperado por el cliente.
 */
function mapOrderStatusToClient(status: string): string {
  switch (status) {
    case "PENDING":
      return "Pago pendiente"
    case "PAID":
      return "Pago recibido, preparando"
    case "SHIPPED":
      return "En camino"
    case "DELIVERED":
      return "Entregado"
    case "CANCELLED":
      return "Cancelado"
    default:
      return status
  }
}

/**
 * 1. Consulta productos para el asistente:
 * Solo publicados y con stock, orden razonable, máximo 5 resultados,
 * búsqueda sin tildes ni mayúsculas, filtros por marca, género, talla y precio máximo.
 * Si el texto no encuentra nada, se repite quitando la última palabra (hasta 3 veces y nunca
 * por debajo de una palabra): "chuck 70 negro bota" → "chuck 70 negro" → "chuck 70". Así el
 * asistente no le dice al cliente que no hay cuando el modelo sí existe con otro color o nombre.
 * Si en la talla pedida no hay nada, se repite sin talla y se avisa en sizeNotAvailable y note.
 */
export async function searchAssistantProducts(
  query: AssistantProductsQuery,
  baseUrl: string
): Promise<AssistantProductsResponse> {
  const limit = Math.min(5, Math.max(1, query.limit || 5))

  // La gente escribe "vasn", "nb", "old school": se corrige antes de buscar.
  const aliased = applySearchAliases(query.q, query.brand)
  const q = aliased.q ? normalizeSearchText(aliased.q) : ""

  const filter: AppProductFilter = {
    status: "active",
    hasStock: "yes",
    ...(q ? { q } : {}),
    ...(aliased.brand ? { marca: aliased.brand } : {}),
    ...(query.gender ? { genero: query.gender } : {}),
    ...(query.size ? { talla: query.size } : {}),
    ...(query.maxPrice ? { precio_max: String(query.maxPrice) } : {}),
    ...(query.onSale ? { isOnSaleOnly: true } : {}),
  }

  const { result, relaxedQuery, notes: fallbackNotes, sizeNotAvailable } = await searchWithFallbacks(filter, limit)
  const sizeForColors = sizeNotAvailable ? undefined : query.size

  // Solo se leen las guías por referencia si hay productos que mostrar.
  const sizeGuides = result.products.length > 0 ? await getActiveSizeGuides() : []
  const products: AssistantProductDTO[] = result.products.map((prod) => {
    const availableVariants = prod.variants.filter((v) => (v.stock ?? 0) > 0)
    const sizes = Array.from(new Set(availableVariants.map((v) => v.size)))

    const color =
      availableVariants[0]?.color ||
      prod.variants[0]?.color ||
      ""

    const hasSale = Boolean(prod.isOnSale && prod.salePrice && prod.salePrice > 0)
    const effectivePrice = hasSale ? Number(prod.salePrice) : prod.basePrice

    return {
      name: prod.name,
      brand: prod.brandName || prod.brand || "",
      category: prod.category?.name || "",
      gender: (prod.gender || "unisex").toLowerCase(),
      color,
      price: effectivePrice,
      originalPrice: hasSale ? prod.basePrice : null,
      salePrice: hasSale ? Number(prod.salePrice) : null,
      currency: "COP",
      sizesAvailable: sizes,
      inStock: true,
      url: productUrl(baseUrl, prod.slug),
      imageUrl: prod.images[0]?.url || "",
      whatsappImageUrl: whatsappImage(prod.images[0]?.url),
      otherColors: mapOtherColors(prod.colorSiblings ?? [], prod.id, baseUrl, sizeForColors),
      ...toAssistantSizeGuide(pickSizeGuide(prod, sizeGuides)),
    }
  })

  const notes: string[] = [...fallbackNotes]
  if (sizeNotAvailable) {
    notes.push(
      `No hay stock en talla ${sizeNotAvailable}. Estos productos sí tienen stock en otras tallas (sizesAvailable): dile al cliente que en talla ${sizeNotAvailable} no hay y ofrécele esas tallas. No digas que el modelo no existe.`
    )
  }
  if (relaxedQuery) {
    notes.push(`No hubo coincidencia exacta con "${filter.q}". Estos resultados son para "${relaxedQuery}": preséntalos como opciones parecidas.`)
  }

  return {
    total: result.total,
    products,
    ...(relaxedQuery ? { relaxedQuery } : {}),
    ...(sizeNotAvailable ? { sizeNotAvailable } : {}),
    ...(notes.length ? { note: notes.join(" ") } : {}),
  }
}

/**
 * Busca y, si el texto no encuentra nada, repite quitando la última palabra (hasta 3 veces y nunca
 * por debajo de una palabra): "chuck 70 negro bota" → "chuck 70 negro" → "chuck 70".
 */
type SearchOutcome = Awaited<ReturnType<typeof searchRelaxingText>> & {
  notes: string[]
  sizeNotAvailable?: string
}

/**
 * Busca con el filtro y, si no encuentra nada, intenta en este orden (cada intento también
 * quita palabras del final, ver searchRelaxingText):
 * 1. Sin talla: para decir "en talla 4 no hay, sí en 7 a 11" en vez de "no hay ese modelo".
 * 2. Sin marca (con y sin talla): la marca pudo venir mal (el cliente escribió otra o el
 *    asistente la dedujo mal).
 * 3. Corrigiendo errores de escritura contra las palabras del catálogo ("ultrarage" →
 *    "ultrarange"), con las mismas variantes.
 * Cada intento que encuentra algo deja una nota para el asistente.
 */
async function searchWithFallbacks(filter: AppProductFilter, limit: number): Promise<SearchOutcome> {
  const first = await searchVariants(filter, limit)
  if (first.result.total > 0 || !filter.q) return first

  const corrected = correctQueryTypos(filter.q, await getCatalogVocabulary())
  if (!corrected.changed) return first
  const fixed = await searchVariants({ ...filter, q: corrected.q }, limit)
  if (fixed.result.total === 0) return first
  return {
    ...fixed,
    relaxedQuery: fixed.relaxedQuery ?? corrected.q,
    notes: [`La búsqueda "${filter.q}" parecía mal escrita; se buscó "${corrected.q}".`, ...fixed.notes],
  }
}

async function searchVariants(filter: AppProductFilter, limit: number): Promise<SearchOutcome> {
  const variants: Array<{ filter: AppProductFilter; withoutSize: boolean; withoutBrand: boolean }> = [
    { filter, withoutSize: false, withoutBrand: false },
  ]
  if (filter.talla) variants.push({ filter: { ...filter, talla: undefined }, withoutSize: true, withoutBrand: false })
  if (filter.marca && filter.q) {
    variants.push({ filter: { ...filter, marca: undefined }, withoutSize: false, withoutBrand: true })
    if (filter.talla) variants.push({ filter: { ...filter, marca: undefined, talla: undefined }, withoutSize: true, withoutBrand: true })
  }

  let firstResult: Awaited<ReturnType<typeof searchRelaxingText>> | null = null
  for (const variant of variants) {
    const found = await searchRelaxingText(variant.filter, limit)
    firstResult ??= found
    if (found.result.total === 0) continue
    const notes = variant.withoutBrand
      ? [`Con la marca "${filter.marca}" no hubo resultados; estos se encontraron sin marca: revisa el campo brand de cada producto antes de ofrecerlo.`]
      : []
    return { ...found, notes, ...(variant.withoutSize ? { sizeNotAvailable: filter.talla } : {}) }
  }
  return { ...(firstResult as Awaited<ReturnType<typeof searchRelaxingText>>), notes: [] }
}

const VOCABULARY_TTL_MS = 10 * 60 * 1000
let vocabularyCache: { at: number; words: Set<string> } | null = null

/** Palabras de los nombres de productos publicados y marcas. Se recalcula cada 10 minutos. */
async function getCatalogVocabulary(): Promise<Set<string>> {
  if (vocabularyCache && Date.now() - vocabularyCache.at < VOCABULARY_TTL_MS) return vocabularyCache.words
  try {
    const words = buildVocabulary(await findPublishedProductNames())
    vocabularyCache = { at: Date.now(), words }
    return words
  } catch {
    return new Set()
  }
}

/** Solo para pruebas: olvida el vocabulario guardado. */
export function resetAssistantVocabularyCache(): void {
  vocabularyCache = null
}

async function searchRelaxingText(
  filter: AppProductFilter,
  limit: number
): Promise<{ result: Awaited<ReturnType<typeof getProducts>>; relaxedQuery?: string }> {
  const result = await getProducts(filter, limit)
  if (result.total > 0 || !filter.q) return { result }

  const words = filter.q.split(/\s+/).filter(Boolean)
  for (let attempt = 0; attempt < MAX_RELAXED_SEARCHES && words.length > 1; attempt++) {
    words.pop()
    const shorter = words.join(" ")
    const retry = await getProducts({ ...filter, q: shorter }, limit)
    if (retry.total > 0) return { result: retry, relaxedQuery: shorter }
  }
  return { result }
}

/**
 * 2. Consulta disponibilidad de stock para un producto y talla:
 * Nunca devuelve cantidades exactas; lowStock con 2 o menos unidades.
 * Si la talla no existe, devuelve available: false y sizesAvailable.
 */
export async function checkAssistantStock(
  query: AssistantStockQuery,
  baseUrl: string
): Promise<AssistantStockResponse | null> {
  const product = await findProductForStockCheck(query.product)
  if (!product) return null

  const targetSize = query.size.trim().toLowerCase()
  const matchingVariant = product.variants.find(
    (v) => v.size.trim().toLowerCase() === targetSize
  )

  const availableVariants = product.variants.filter((v) => (v.stock ?? 0) > 0)
  const sizesAvailable = Array.from(new Set(availableVariants.map((v) => v.size)))

  const price = product.isOnSale && product.salePrice
    ? Number(product.salePrice)
    : Number(product.basePrice)

  const url = productUrl(baseUrl, product.slug)

  // Fotos y otros colores solo se agregan si existen, para no cambiar la respuesta de siempre.
  const extras: Pick<AssistantStockResponse, "whatsappImageUrl" | "otherColors" | "sizeGuide"> = {}
  const mainImage = product.images?.[0]?.url
  if (mainImage) extras.whatsappImageUrl = buildWhatsAppImageUrl(mainImage)
  const otherColors = mapOtherColors(product.colorFamily?.products ?? [], product.id, baseUrl, query.size)
  if (otherColors.length > 0) extras.otherColors = otherColors
  Object.assign(extras, toAssistantSizeGuide(pickSizeGuide(product, await getActiveSizeGuides())))

  if (!matchingVariant) {
    return {
      product: product.name,
      size: query.size.trim(),
      available: false,
      lowStock: false,
      price,
      currency: "COP",
      url,
      sizesAvailable,
      ...extras,
    }
  }

  const stock = matchingVariant.stock ?? 0
  const available = stock > 0
  const lowStock = available && stock <= 2

  const response: AssistantStockResponse = {
    product: product.name,
    size: matchingVariant.size,
    available,
    lowStock,
    price,
    currency: "COP",
    url,
    ...extras,
  }

  if (!available) {
    response.sizesAvailable = sizesAvailable
  }

  return response
}

/**
 * 3. Consulta de seguimiento de pedidos:
 * Regla de verificación: cédula igual Y (teléfono igual a los últimos 10 dígitos de waPhone O número igual).
 * Devuelve hasta 3 pedidos más recientes sin exponer datos personales (PII).
 */
export async function searchAssistantOrders(
  query: AssistantOrderQuery
): Promise<AssistantOrdersResponse | null> {
  const normCedula = normalizeDigits(query.cedula)
  const normWaPhone = normalizePhone10(query.waPhone)

  if (!normCedula || !normWaPhone) {
    return null
  }

  const orders = await findOrdersForAssistant(normCedula)
  if (orders.length === 0) {
    return null
  }

  // Filtrar y verificar pedidos según la regla del contrato
  const queryNumber = query.number?.trim().toLowerCase().replace(/^#|^os-/i, "")

  const verifiedOrders = orders.filter((order) => {
    // 1. Verificación de cédula
    const orderDoc = normalizeDigits(
      order.customerDocument ||
      String((order.shippingAddress as Record<string, unknown> | null)?.cedula ?? "") ||
      order.user?.cedula ||
      ""
    )
    if (orderDoc !== normCedula) {
      return false
    }

    // 2. Verificación de waPhone o número
    const orderPhone = normalizePhone10(
      order.customerPhone ||
      String((order.shippingAddress as Record<string, unknown> | null)?.phone ?? "") ||
      ""
    )

    const phoneMatches = orderPhone.length >= 7 && normWaPhone.endsWith(orderPhone)

    let numberMatches = false
    if (queryNumber) {
      const idClean = order.id.toLowerCase().replace(/^#|^os-/i, "")
      numberMatches =
        idClean === queryNumber ||
        idClean.slice(-8) === queryNumber ||
        order.id.toLowerCase() === query.number?.trim().toLowerCase()
    }

    return phoneMatches || numberMatches
  })

  if (verifiedOrders.length === 0) {
    return null
  }

  // Máximo 3 pedidos más recientes
  const topOrders = verifiedOrders.slice(0, 3)

  const trackingPort = getShippingTrackingAdapter()

  const formattedOrders: AssistantOrderDTO[] = await Promise.all(
    topOrders.map(async (order) => {
      const orderNumber = order.id.startsWith("OS-")
        ? order.id
        : `OS-${order.id.slice(-8).toUpperCase()}`

      const itemsSummary = order.items
        .map((item) =>
          item.variant
            ? `${item.product.name}, talla ${item.variant.size}`
            : item.product.name
        )
        .join("; ")

      const hasTracking = Boolean(order.trackingNumber)
      const carrierLabel = hasTracking
        ? order.carrier === "OTHER"
          ? "Otra"
          : "Envía"
        : null

      let tracking: TrackingEvent | null = null
      let trackingUrl: string | null = null

      if (hasTracking && order.trackingNumber) {
        trackingUrl = trackingPort.buildTrackingUrl(order.trackingNumber)
        // Solo intentar seguimiento en vivo con Envía o sin carrier específico
        if (order.carrier === "ENVIA" || !order.carrier) {
          tracking = await trackingPort.getTracking(order.trackingNumber)
        }
      }

      const isDeliveredOrCancelled =
        order.status === "DELIVERED" || order.status === "CANCELLED"
      const eta = isDeliveredOrCancelled ? null : "3 a 5 días hábiles"

      return {
        number: orderNumber,
        createdAt: order.createdAt.toISOString().slice(0, 10),
        status: mapOrderStatusToClient(order.status),
        items: itemsSummary,
        carrier: carrierLabel,
        trackingNumber: order.trackingNumber ?? null,
        tracking,
        trackingUrl,
        eta,
      }
    })
  )

  return { orders: formattedOrders }
}

export type AssistantCheckoutLinkResponse =
  | {
      available: true
      url: string
      code: string
      product: string
      size: string
      color: string
      quantity: number
      unitPrice: number
      total: number
      currency: string
    }
  | {
      available: false
      product: string
      size: string
      sizesAvailable: string[]
      productUrl: string
    }

/**
 * 4. Genera un enlace de checkout personalizado para un producto + talla con stock real.
 * Usa /r/<code>?checkout=<variantId>&qty=<n> para fijar atribución os_lead + UTM sin exponer PII ni precios en URL.
 */
export async function createAssistantCheckoutLink(
  input: AssistantCheckoutLinkInput,
  baseUrl: string
): Promise<AssistantCheckoutLinkResponse | null> {
  const product = await findProductForStockCheck(input.product)
  if (!product) return null

  const targetSize = input.size.trim().toLowerCase()
  const targetColor = input.color?.trim().toLowerCase()
  const matchingBySize = product.variants.filter(
    (v) => v.size.trim().toLowerCase() === targetSize
  )
  const matchingVariant =
    (targetColor
      ? matchingBySize.find((v) => v.color.trim().toLowerCase() === targetColor)
      : undefined) ??
    matchingBySize.find((v) => (v.stock ?? 0) >= input.quantity) ??
    matchingBySize[0]

  const availableVariants = product.variants.filter((v) => (v.stock ?? 0) > 0)
  const sizesAvailable = Array.from(new Set(availableVariants.map((v) => v.size)))
  const cleanBase = baseUrl.replace(/\/+$/, "")

  if (!matchingVariant || (matchingVariant.stock ?? 0) < input.quantity) {
    return {
      available: false,
      product: product.name,
      size: input.size.trim(),
      sizesAvailable,
      productUrl: `${cleanBase}/productos/${product.slug}`,
    }
  }

  const short = await createShortLink({
    waPhone: input.waPhone,
    productSlug: product.slug,
    utmCampaign: input.utmCampaign ?? "asistente_checkout",
    name: input.name,
    baseUrl: cleanBase,
  })

  const unitPrice =
    product.isOnSale && product.salePrice
      ? Number(product.salePrice)
      : Number(product.basePrice)

  const checkoutUrl = new URL(short.url)
  checkoutUrl.searchParams.set("checkout", matchingVariant.id)
  checkoutUrl.searchParams.set("qty", String(input.quantity))

  return {
    available: true,
    url: checkoutUrl.toString(),
    code: short.code,
    product: product.name,
    size: matchingVariant.size,
    color: matchingVariant.color,
    quantity: input.quantity,
    unitPrice,
    total: unitPrice * input.quantity,
    currency: "COP",
  }
}

export type PreloadCheckoutVariantResult =
  | {
      ok: true
      item: {
        id: string
        productId: string
        slug: string
        name: string
        brand: string | null
        imageUrl: string | null
        size: string
        color: string
        price: number
        originalPrice: number
        quantity: number
        sku: string
        maxQuantity: number
      }
    }
  | {
      ok: false
      reason: "NOT_FOUND" | "OUT_OF_STOCK"
      productSlug?: string
      productName?: string
    }

/**
 * Resuelve en el servidor una variante para precargar /checkout desde un link del bot.
 * Nunca confía en precios del cliente: calcula precio y stock real desde PostgreSQL.
 */
export async function resolvePublishedVariantForCheckout(
  variantId: string,
  requestedQty = 1
): Promise<PreloadCheckoutVariantResult> {
  const variant = await findPublishedVariantForCheckout(variantId)
  if (!variant || !variant.product) {
    return { ok: false, reason: "NOT_FOUND" }
  }

  const stock = variant.stock ?? 0
  if (stock <= 0) {
    return {
      ok: false,
      reason: "OUT_OF_STOCK",
      productSlug: variant.product.slug,
      productName: variant.product.name,
    }
  }

  const qty = Math.min(Math.max(1, Math.min(5, Math.floor(requestedQty))), stock)
  const basePrice = Number(variant.product.basePrice)
  const salePrice =
    variant.product.isOnSale && variant.product.salePrice
      ? Number(variant.product.salePrice)
      : null
  const price = salePrice ?? basePrice

  const colorImage = variant.product.images.find(
    (img) => img.color && img.color.toLowerCase() === variant.color.toLowerCase()
  )
  const imageUrl = colorImage?.url ?? variant.product.images[0]?.url ?? null
  const brand =
    (variant.product as { brandRef?: { name?: string | null } | null; brand?: string | null })
      .brandRef?.name ??
    (variant.product as { brand?: string | null }).brand ??
    null

  return {
    ok: true,
    item: {
      id: variant.id,
      productId: variant.product.id,
      slug: variant.product.slug,
      name: variant.product.name,
      brand,
      imageUrl,
      size: variant.size,
      color: variant.color,
      price,
      originalPrice: basePrice,
      quantity: qty,
      sku: variant.sku,
      maxQuantity: stock,
    },
  }
}
