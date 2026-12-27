import type { Metadata } from "next"
import { formatCOP } from "@/lib/shop-utils"
import { DEFAULT_SHIPPING_RATES, type ShippingRates } from "@/lib/shipping"
import { DELIVERY_BUSINESS_DAYS } from "@/lib/conversion-signals"
import { RETURN_WINDOW_DAYS } from "@/lib/store-promises"
import { isRealColor } from "@/lib/colors"
import type { ProductFaq } from "@/lib/product-faq"
import { INTERNAL_CATEGORY_SLUG } from "@/lib/internal-category"

const TITLE_MAX = 60
const DESCRIPTION_MAX = 155

export interface SeoReview {
  userName: string
  rating: number
  title: string | null
  body: string
  createdAt: Date | string
}

export interface SeoProduct {
  name: string
  slug: string
  brand: string | null
  description: string | null
  metaTitle: string | null
  metaDescription: string | null
  category: { name: string; slug: string }
  images: { url: string; alt?: string }[]
  variants: { sku: string; color: string; stock: number }[]
  basePrice: number
  salePrice: number | null
  isOnSale: boolean
  faqs: ProductFaq[]
}

export interface SeoContext {
  siteUrl: string
  storeName: string
  reviews: SeoReview[]
  reviewStats: { avg: number; count: number }
  returnWindowDays?: number
  /** Tarifas vigentes. Si no llegan, se usan los valores de respaldo. */
  shipping?: ShippingRates
  /** Envío que se cotiza. Con el estándar apagado es el express: sin envío gratis y con su tarifa. */
  quotedShipping?: "standard" | "express"
  delivery?: { min: number; max: number }
  /** Para fijar `priceValidUntil` de forma determinista en pruebas. */
  now?: Date
}

export function truncateAtWord(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim()
  if (clean.length <= max) return clean
  const cut = clean.slice(0, max - 1)
  const lastSpace = cut.lastIndexOf(" ")
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trim()}…`
}

/** Las marcas de relleno ("Sin marca", "Por nombrar (002001)") no se muestran a Google. */
export function seoBrand(name: string | null): string | null {
  const brand = name?.trim()
  return brand && !/^(sin marca|por nombrar)/i.test(brand) ? brand : null
}

export function getDisplayPrice(product: Pick<SeoProduct, "basePrice" | "salePrice" | "isOnSale">): number {
  return product.isOnSale && product.salePrice ? product.salePrice : product.basePrice
}

export function buildProductTitle(product: SeoProduct, storeName: string): string {
  if (product.metaTitle?.trim()) return product.metaTitle.trim()
  const suffix = ` | ${storeName}`
  const brand = seoBrand(product.brand)
  const withBrand =
    brand && !product.name.toLowerCase().includes(brand.toLowerCase())
      ? `${product.name} ${brand}`
      : product.name
  const commercial = ` | Comprar en Colombia - ${storeName}`
  if (withBrand.length + commercial.length <= TITLE_MAX) return `${withBrand}${commercial}`
  if (withBrand.length + suffix.length <= TITLE_MAX) return `${withBrand}${suffix}`
  if (product.name.length + suffix.length <= TITLE_MAX) return `${product.name}${suffix}`
  return `${truncateAtWord(product.name, TITLE_MAX - suffix.length)}${suffix}`
}

export function buildProductDescription(product: SeoProduct, storeName: string, returnWindowDays = RETURN_WINDOW_DAYS): string {
  if (product.metaDescription?.trim()) return truncateAtWord(product.metaDescription, DESCRIPTION_MAX)
  const base = product.description?.trim()
  if (base && base.length >= 70) return truncateAtWord(base, DESCRIPTION_MAX)
  const brand = seoBrand(product.brand)
  const brandPart = brand ? ` ${brand}` : ""
  const generated =
    `Compra ${product.name}${brandPart} en ${storeName} desde ${formatCOP(getDisplayPrice(product))}. ` +
    `Envío a todo Colombia y ${returnWindowDays} días para cambios.`
  return truncateAtWord(base ? `${base} ${generated}` : generated, DESCRIPTION_MAX)
}

export function absoluteUrl(url: string, siteUrl: string): string {
  if (/^https?:\/\//i.test(url)) return url
  return `${siteUrl}${url.startsWith("/") ? "" : "/"}${url}`
}

export function buildProductUrl(slug: string, siteUrl: string): string {
  return `${siteUrl}/productos/${slug}`
}

const CLOUDINARY_UPLOAD_RE = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.*)$/i

/**
 * Optimiza imágenes de Cloudinary para Open Graph (WhatsApp, Facebook, X):
 * recorta bordes blancos sobrantes (`e_trim:10`), deja el producto en un cuadrado central de ~620x600
 * (WhatsApp muestra una miniatura cuadrada recortada del centro) y lo encuadra a 1200x630 JPG.
 * El relleno toma el color del borde de la foto (`b_auto:border`): con fondo blanco las fotos de fondo
 * gris quedaban como un recuadro gris pegado. `q_auto:best` porque WhatsApp vuelve a comprimir la miniatura.
 */
export function buildOpenGraphImage(url: string, alt: string): { url: string; alt: string; width?: number; height?: number } {
  const match = url.match(CLOUDINARY_UPLOAD_RE)
  if (!match) return { url, alt }
  const [, prefix, rest] = match
  if (rest.startsWith("e_trim:") || rest.includes("w_1200,h_630")) {
    return { url, alt, width: 1200, height: 630 }
  }
  return {
    url: `${prefix}e_trim:10/c_fit,w_620,h_600/c_lpad,w_1200,h_630,b_auto:border,q_auto:best,f_jpg/${rest}`,
    alt,
    width: 1200,
    height: 630,
  }
}

/**
 * Foto de producto para enviarla como imagen en WhatsApp (no como vista previa de un enlace):
 * conserva el encuadre original, la limita a 1200 px por lado y la entrega en JPG de alta calidad.
 * La vista previa de un enlace siempre es una miniatura que WhatsApp reduce y recomprime;
 * una imagen enviada se ve completa y nítida. Si la URL no es de Cloudinary se devuelve igual.
 */
export function buildWhatsAppImageUrl(url: string): string {
  const match = url.match(CLOUDINARY_UPLOAD_RE)
  if (!match) return url
  const [, prefix, rest] = match
  if (rest.startsWith("c_limit,w_1200,h_1200/")) return url
  return `${prefix}c_limit,w_1200,h_1200/q_auto:best,f_jpg/${rest}`
}

export function buildProductMetadata(product: SeoProduct, ctx: SeoContext): Metadata {
  const returnDays = ctx.returnWindowDays ?? RETURN_WINDOW_DAYS
  const title = buildProductTitle(product, ctx.storeName)
  const description = buildProductDescription(product, ctx.storeName, returnDays)
  const url = buildProductUrl(product.slug, ctx.siteUrl)
  const images = product.images.slice(0, 4).map((image) =>
    buildOpenGraphImage(absoluteUrl(image.url, ctx.siteUrl), image.alt || product.name)
  )
  const price = getDisplayPrice(product)
  const brand = seoBrand(product.brand)

  return {
    title: { absolute: title },
    description,
    // ?color= y otros parámetros apuntan siempre a la URL limpia del producto.
    alternates: { canonical: url },
    openGraph: { type: "website", url, title, description, siteName: ctx.storeName, locale: "es_CO", images },
    twitter: { card: "summary_large_image", title, description, images: images.map((i) => i.url) },
    other: {
      "product:price:amount": String(Math.round(price)),
      "product:price:currency": "COP",
      "product:availability": product.variants.some((v) => v.stock > 0) ? "in stock" : "out of stock",
      ...(brand ? { "product:brand": brand } : {}),
    },
  }
}

function priceValidUntil(now: Date): string {
  const d = new Date(now)
  d.setUTCFullYear(d.getUTCFullYear() + 1)
  return d.toISOString().slice(0, 10)
}

export function buildProductJsonLd(product: SeoProduct, ctx: SeoContext): Record<string, unknown> {
  const returnDays = ctx.returnWindowDays ?? RETURN_WINDOW_DAYS
  const shipping = ctx.shipping ?? DEFAULT_SHIPPING_RATES
  const url = buildProductUrl(product.slug, ctx.siteUrl)
  const price = getDisplayPrice(product)
  const inStock = product.variants.some((v) => v.stock > 0)
  const colors = [...new Set(product.variants.map((v) => v.color).filter(isRealColor))]
  const seller = { "@type": "Organization", name: ctx.storeName, url: ctx.siteUrl }

  const offer = {
    "@type": "Offer",
    url,
    price: price.toFixed(0),
    priceCurrency: "COP",
    priceValidUntil: priceValidUntil(ctx.now ?? new Date()),
    availability: inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
    itemCondition: "https://schema.org/NewCondition",
    seller,
    shippingDetails: {
      "@type": "OfferShippingDetails",
      shippingRate: {
        "@type": "MonetaryAmount",
        value:
          ctx.quotedShipping === "express"
            ? shipping.expressCost
            : price >= shipping.freeThreshold ? 0 : shipping.standardCost,
        currency: "COP",
      },
      shippingDestination: { "@type": "DefinedRegion", addressCountry: "CO" },
      deliveryTime: {
        "@type": "ShippingDeliveryTime",
        handlingTime: { "@type": "QuantitativeValue", minValue: 0, maxValue: 1, unitCode: "DAY" },
        transitTime: {
          "@type": "QuantitativeValue",
          minValue: (ctx.delivery ?? DELIVERY_BUSINESS_DAYS).min,
          maxValue: (ctx.delivery ?? DELIVERY_BUSINESS_DAYS).max,
          unitCode: "DAY",
        },
      },
    },
    hasMerchantReturnPolicy: {
      "@type": "MerchantReturnPolicy",
      applicableCountry: "CO",
      returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
      merchantReturnDays: returnDays,
      returnMethod: "https://schema.org/ReturnByMail",
      returnFees: "https://schema.org/FreeReturn",
    },
  }

  const productNode: Record<string, unknown> = {
    "@type": "Product",
    "@id": `${url}#product`,
    name: product.name,
    url,
    image: product.images.map((i) => absoluteUrl(i.url, ctx.siteUrl)),
    category: product.category.name,
    offers: offer,
  }
  const description = buildProductDescription(product, ctx.storeName, returnDays)
  if (description) productNode.description = description
  if (product.variants[0]?.sku) productNode.sku = product.variants[0].sku
  const brand = seoBrand(product.brand)
  if (brand) productNode.brand = { "@type": "Brand", name: brand }
  if (colors.length > 0) productNode.color = colors.join(", ")

  if (ctx.reviewStats.count > 0) {
    productNode.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: ctx.reviewStats.avg.toFixed(1),
      reviewCount: ctx.reviewStats.count,
      bestRating: 5,
      worstRating: 1,
    }
    productNode.review = ctx.reviews.slice(0, 10).map((review) => ({
      "@type": "Review",
      author: { "@type": "Person", name: review.userName },
      datePublished: new Date(review.createdAt).toISOString().slice(0, 10),
      ...(review.title ? { name: review.title } : {}),
      reviewBody: review.body,
      reviewRating: { "@type": "Rating", ratingValue: review.rating, bestRating: 5, worstRating: 1 },
    }))
  }

  const breadcrumb = {
    "@type": "BreadcrumbList",
    itemListElement: [
      { name: "Inicio", item: ctx.siteUrl },
      { name: "Productos", item: `${ctx.siteUrl}/productos` },
      // La categoría interna de importación no tiene página pública (404).
      ...(product.category.slug === INTERNAL_CATEGORY_SLUG ? [] : [{ name: product.category.name, item: `${ctx.siteUrl}/c/${product.category.slug}` }]),
      { name: product.name, item: url },
    ].map((entry, index) => ({ "@type": "ListItem", position: index + 1, ...entry })),
  }

  const graph: Record<string, unknown>[] = [productNode, breadcrumb]
  if (product.faqs.length > 0) {
    graph.push({
      "@type": "FAQPage",
      mainEntity: product.faqs.map((faq) => ({
        "@type": "Question",
        name: faq.q,
        acceptedAnswer: { "@type": "Answer", text: faq.a },
      })),
    })
  }

  return { "@context": "https://schema.org", "@graph": graph }
}

/** JSON-LD seguro para incrustar en un <script>: evita cerrar la etiqueta con "</script>". */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(new RegExp("\\u2028", "g"), "\\u2028")
    .replace(new RegExp("\\u2029", "g"), "\\u2029")
}

/** Datos de la tienda para el inicio: nombre y logo en los resultados de Google. */
export function buildSiteJsonLd(ctx: { siteUrl: string; storeName: string; contactEmail?: string | null; contactPhone?: string | null }) {
  const contact = ctx.contactEmail || ctx.contactPhone
    ? {
        contactPoint: {
          "@type": "ContactPoint",
          contactType: "customer service",
          areaServed: "CO",
          availableLanguage: "es",
          ...(ctx.contactEmail ? { email: ctx.contactEmail } : {}),
          ...(ctx.contactPhone ? { telephone: ctx.contactPhone } : {}),
        },
      }
    : {}
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "Organization", "@id": `${ctx.siteUrl}/#organization`, name: ctx.storeName, url: ctx.siteUrl, logo: `${ctx.siteUrl}/logos/logopositivo.svg`, ...contact },
      { "@type": "WebSite", "@id": `${ctx.siteUrl}/#website`, name: ctx.storeName, url: ctx.siteUrl, inLanguage: "es-CO", publisher: { "@id": `${ctx.siteUrl}/#organization` } },
    ],
  }
}
