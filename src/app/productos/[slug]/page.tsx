import { getPickupStores } from "@/server/services/store.service"
import TrackRecentlyViewed from "@/components/product/TrackRecentlyViewed"
import ProductCutoutImage from "@/components/product/ProductCutoutImage"
import { cache } from "react"
import { INTERNAL_CATEGORY_SLUG } from "@/lib/internal-category"
import { notFound } from "next/navigation"
import Link from "next/link"
import type { Metadata } from "next"
import { getProductBySlug } from "@/server/services/product.service"
import { getHomeDeliveryPromise, getPublicStoreInfo, type HomeDeliveryPromise } from "@/server/services/store-settings.service"
import { DEFAULT_SHIPPING_METHOD_SWITCHES, DEFAULT_SHIPPING_RATES } from "@/lib/shipping"
import { getPublicSiteContent, getStorefrontSettings } from "@/server/services/site-content.service"
import { getBrandDetailById } from "@/server/services/brand.service"
import { getSizeGuideForProduct } from "@/server/services/size-guide.service"
import { getProductReviews, getProductReviewStats } from "@/server/services/review.service"
import ProductDetail from "@/components/product/ProductDetail"
import MetaViewContent from "@/components/tracking/MetaViewContent"
import CrossSelling from "@/components/product/CrossSelling"
import RelatedProducts from "@/components/product/RelatedProducts"
import ProductReviews from "@/components/product/ProductReviews"
import StoreAvailability from "@/components/product/StoreAvailability"
import WhyBuy from "@/components/product/WhyBuy"
import ProductFaqSection from "@/components/product/ProductFaqSection"
import ClosingCta from "@/components/product/ClosingCta"
import { buildProductJsonLd, buildProductMetadata, getDisplayPrice, serializeJsonLd } from "@/lib/seo/product-seo"
import { resolveProductContent } from "@/lib/product-content-resolver"
import { buildWhatsappUrl } from "@/lib/whatsapp"
import { getSiteUrl } from "@/lib/site-url"
import Reveal from "@/components/ui/Reveal"

const FALLBACK_HOME_DELIVERY: HomeDeliveryPromise = {
  rates: DEFAULT_SHIPPING_RATES,
  shippingMethods: DEFAULT_SHIPPING_METHOD_SWITCHES,
  method: "standard",
  freeThreshold: DEFAULT_SHIPPING_RATES.freeThreshold,
  delivery: { min: 3, max: 5 },
}

interface PageProps {
  params: Promise<{ slug: string }>
  /** `?color=` llega desde las miniaturas del catálogo para abrir ese color. */
  searchParams?: Promise<{ color?: string }>
}

/** Una sola consulta por petición: la comparten `generateMetadata` y la página. */
const loadProduct = cache(getProductBySlug)

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params
  const product = await loadProduct(slug)

  if (!product) {
    return { title: "Producto no encontrado | One Star", robots: { index: false, follow: false } }
  }

  // Consulta secuencial: primero producto, luego dependencias en paralelo
  const [brandDetail, globalContent, settings] = await Promise.all([
    product.brandId ? getBrandDetailById(product.brandId) : null,
    getPublicSiteContent(),
    getPublicStoreInfo().catch(() => null),
  ])

  const resolved = resolveProductContent({
    product: { highlights: product.highlights, faqs: product.faqs },
    brand: brandDetail,
    global: globalContent,
    hasWhatsapp: Boolean(settings?.whatsapp),
  })

  return buildProductMetadata(
    { ...product, faqs: resolved.faqs },
    {
      siteUrl: getSiteUrl(),
      storeName: settings?.storeName ?? "One Star",
      reviews: [],
      reviewStats: { avg: 0, count: 0 },
      returnWindowDays: resolved.returnWindowDays,
    }
  )
}

export default async function ProductPage({ params, searchParams }: PageProps) {
  const { slug } = await params
  const { color: initialColor } = (await searchParams) ?? {}
  const product = await loadProduct(slug)

  if (!product) notFound()

  // Consulta secuencial: primero producto, luego dependencias en paralelo
  const [brandDetail, globalContent, productReviews, productReviewStats, settings, homeDelivery, pickupStores, storefront, referenceGuide] = await Promise.all([
    product.brandId ? getBrandDetailById(product.brandId) : null,
    getPublicSiteContent(),
    getProductReviews(product.id),
    getProductReviewStats(product.id),
    getPublicStoreInfo().catch(() => null),
    getHomeDeliveryPromise().catch(() => FALLBACK_HOME_DELIVERY),
    getPickupStores().catch(() => []),
    getStorefrontSettings(),
    getSizeGuideForProduct(product),
  ])

  // Guía de tallas: la propia de esta referencia (admin → Guías de tallas) reemplaza la de la marca.
  const sizeGuideBrand = referenceGuide
    ? { ...(brandDetail ?? { name: product.brand ?? null }), referenceGuide }
    : brandDetail

  const hasWhatsapp = Boolean(settings?.whatsapp)
  const resolvedContent = resolveProductContent({
    product: { highlights: product.highlights, faqs: product.faqs },
    brand: brandDetail,
    global: globalContent,
    hasWhatsapp,
    shipping: homeDelivery.rates,
    freeThreshold: homeDelivery.freeThreshold,
    delivery: homeDelivery.delivery,
  })

  const displayPrice = getDisplayPrice(product)
  const whatsappUrl = buildWhatsappUrl(
    settings?.whatsapp,
    `Hola, quiero comprar ${product.name} (${getSiteUrl()}/productos/${product.slug}) y tengo una duda.`
  )

  const jsonLd = buildProductJsonLd(
    { ...product, faqs: resolvedContent.faqs },
    {
      siteUrl: getSiteUrl(),
      storeName: settings?.storeName ?? "One Star",
      reviews: productReviews,
      reviewStats: productReviewStats,
      returnWindowDays: resolvedContent.returnWindowDays,
      shipping: homeDelivery.rates,
      quotedShipping: homeDelivery.method,
      delivery: homeDelivery.delivery,
    }
  )

  // Disponibilidad online = stock vendible por variante (lo mismo que valida el checkout).
  const webStock = product.variants.reduce((total, variant) => total + variant.stock, 0)
  const storeOptions = pickupStores.map(({ id, name, city }) => ({ id, name, city }))

  return (
    <>
      {/*
        JSON-LD for SEO. Sin `nonce`: el navegador vacía ese atributo tras
        parsear el HTML, así que React veía "" en el DOM contra el valor del
        payload y reportaba un error de hidratación. Un bloque de datos
        `application/ld+json` no se ejecuta, por lo que `script-src` de la CSP
        no lo bloquea y el nonce era innecesario.
      */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Breadcrumb */}
        <nav className="mb-6 flex flex-wrap items-center gap-x-2 gap-y-1 pr-16 font-montserrat text-sm text-[#4A4A4A] dark:text-gray-400 lg:pr-0">
          <Link href="/" className="inline-flex min-h-11 min-w-11 items-center justify-center transition-colors hover:text-[#1C1C1C] dark:hover:text-white">Inicio</Link>
          <span>/</span>
          <Link href="/productos" className="inline-flex min-h-11 min-w-11 items-center transition-colors hover:text-[#1C1C1C] dark:hover:text-white">Productos</Link>
          {product.category && product.category.slug !== INTERNAL_CATEGORY_SLUG && (
            <>
              <span>/</span>
              <Link
                href={`/productos?categoria=${product.category.slug}`}
                className="inline-flex min-h-11 min-w-11 items-center transition-colors hover:text-[#1C1C1C] dark:hover:text-white"
              >
                {product.category.name}
              </Link>
            </>
          )}
          <span>/</span>
          <span className="inline-flex min-h-11 items-center font-medium text-[#1C1C1C] dark:text-white">{product.name}</span>
        </nav>

        {/* ── Main product grid ── */}
        <TrackRecentlyViewed
          item={{ id: product.id, slug: product.slug, name: product.name, brand: product.brand ?? null, imageUrl: product.images[0]?.url ?? null, price: displayPrice }}
        />
        <MetaViewContent
          productId={product.id}
          name={product.name}
          category={product.category?.name ?? ""}
          price={displayPrice}
        />
        <ProductDetail
          product={product}
          reviewStats={productReviewStats}
          promises={resolvedContent.promises}
          whatsappUrl={whatsappUrl}
          brand={sizeGuideBrand}
          initialColor={initialColor}
          pickupStores={storeOptions}
          labels={{ addToCart: storefront.addToCartLabel, buyNow: storefront.buyNowLabel, storeStock: storefront.storeStockText }}
        />

        {/* ── Por qué comprarlo ── */}
        <WhyBuy productName={product.name} highlights={resolvedContent.highlights} promises={resolvedContent.promises} />

        {/* ── Extended description hero (Nike-style) ── */}
        {(product.extendedDescription || product.description) && (
          <Reveal className="relative bg-[#F5F5F5] dark:bg-white/5 rounded-3xl overflow-hidden mb-16 min-h-[280px]">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-center p-10 md:p-16">
              <div>
                <h2 className="font-barlow font-black text-3xl md:text-4xl uppercase text-[#1C1C1C] dark:text-white mb-2 leading-tight">
                  {product.name}
                </h2>
                {product.brand && (
                  <p className="font-montserrat text-xs uppercase tracking-widest text-[#4A4A4A] dark:text-gray-400 mb-6">
                    {product.brand}
                  </p>
                )}
                <p className="font-montserrat text-sm text-[#4A4A4A] dark:text-gray-300 leading-relaxed">
                  {product.extendedDescription ?? product.description}
                </p>
              </div>
              {product.images[1] && (
                <div className="relative h-56 md:h-80">
                  <ProductCutoutImage
                    src={product.images[1].url}
                    alt={product.images[1].alt || product.name}
                    sizes="(max-width: 768px) 100vw, 50vw"
                  />
                </div>
              )}
            </div>
          </Reveal>
        )}
      </div>

      {/* ── Reviews Section ── */}
      <ProductReviews
        productId={product.id}
        initialReviews={productReviews}
        stats={productReviewStats}
      />

      {/* ── FAQ + cierre ── */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12">
        <ProductFaqSection faqs={resolvedContent.faqs} />
        {product.availableOnline !== false && (
          <ClosingCta name={product.name} price={displayPrice} targetId="comprar" />
        )}
      </div>

      {/* ── Store Availability ── */}
      <StoreAvailability
        availableOnline={product.availableOnline ?? true}
        availableInStores={product.availableInStores ?? true}
        stores={storeOptions}
        webStock={webStock}
        storeText={storefront.storeStockText}
      />

      {/* ── Cross-selling ── */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {(product.crossSells?.length ?? 0) > 0 && (
          <div className="mt-8 border-t border-[#E0E0E0] dark:border-white/10 pt-12">
            <CrossSelling products={product.crossSells} />
          </div>
        )}

        {/* ── Related products ── */}
        <RelatedProducts categoryId={product.categoryId} excludeSlug={product.slug} />
      </div>
    </>
  )
}
