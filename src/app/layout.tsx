import type { Metadata } from "next";
import { headers } from "next/headers";
import "./globals.css";
import { getSiteUrl } from "@/lib/site-url";
import PublicSiteFrame from "@/components/PublicSiteFrame";
import Script from "next/script";
import StoreIntro, { STORE_INTRO_SCRIPT } from "@/components/StoreIntro";
import Providers from "@/app/providers";
import MetaPixel from "@/components/tracking/MetaPixel";
import GoogleTagManager from "@/components/tracking/GoogleTagManager";
import GoogleAnalytics from "@/components/tracking/GoogleAnalytics";
import MicrosoftClarity from "@/components/tracking/MicrosoftClarity";
import WebAnalytics from "@/components/tracking/WebAnalytics";
import CookieBanner from "@/components/legal/CookieBanner";

export const metadata: Metadata = {
  // Base para que canónicas e imágenes sociales salgan absolutas con el dominio configurado.
  metadataBase: new URL(getSiteUrl()),
  title: "One Star | Urban Performance",
  description:
    "Tienda de calzado urbano y deportivo premium en Colombia.",
  openGraph: {
    siteName: "One Star",
    locale: "es_CO",
    type: "website",
  },
};

import { getActiveNavigationItems } from "@/server/repositories/navigation.repository";
import { getTopBanner } from "@/server/repositories/top-banner.repository";
import { getPrimaryLogos } from "@/server/repositories/site-logo.repository";
import { getHeaderConfig } from "@/server/repositories/header-config.repository";
import { getMetaPixelPublicConfig, getPublicStorefrontConfig } from "@/server/services/store-settings.service";
import { hasVisibleSaleProducts } from "@/server/services/product.service";
import { isSaleHref } from "@/lib/storefront-copy";
import { DEFAULT_SHIPPING_METHOD_SWITCHES, DEFAULT_SHIPPING_RATES } from "@/lib/shipping";
import { DEFAULT_BOTTOM_NAV, DEFAULT_CHAT_WELCOME, DEFAULT_FOOTER_LINKS } from "@/lib/storefront-copy";
import { DEFAULT_GIFT_CARD_LIMITS } from "@/lib/gift-card";
import { ShippingRatesProvider } from "@/components/storefront/ShippingRatesProvider";

export const dynamic = "force-dynamic";

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  // Queries independientes en paralelo; si la BD falla, la página
  // se renderiza con fallbacks en lugar de caerse entera.
  const [allNavigationItems, topBanner, primaryLogos, headerConfig, metaPixel, storefront, saleHasProducts] = await Promise.all([
    getActiveNavigationItems().catch((error: unknown) => {
      console.error("[layout] getActiveNavigationItems falló:", error);
      return [];
    }),
    getTopBanner().catch((error: unknown) => {
      console.error("[layout] getTopBanner falló:", error);
      return null;
    }),
    getPrimaryLogos().catch((error: unknown) => {
      console.error("[layout] getPrimaryLogos falló:", error);
      return null;
    }),
    getHeaderConfig().catch((error: unknown) => {
      console.error("[layout] getHeaderConfig falló:", error);
      return null;
    }),
    getMetaPixelPublicConfig().catch((error: unknown) => {
      console.error("[layout] getMetaPixelPublicConfig falló:", error);
      return null;
    }),
    getPublicStorefrontConfig().catch((error: unknown) => {
      console.error("[layout] getPublicStorefrontConfig falló:", error);
      return {
        shipping: DEFAULT_SHIPPING_RATES,
        shippingMethods: DEFAULT_SHIPPING_METHOD_SWITCHES,
        chatEnabled: true,
        chatWelcome: DEFAULT_CHAT_WELCOME,
        giftCardValidityMonths: DEFAULT_GIFT_CARD_LIMITS.validityMonths,
        footerLinks: DEFAULT_FOOTER_LINKS,
        bottomNav: DEFAULT_BOTTOM_NAV,
        deliveryMinDays: 3,
        deliveryMaxDays: 5,
        expressDeliveryMinDays: 1,
        expressDeliveryMaxDays: 2,
        pickupReadyMinDays: null,
        pickupReadyMaxDays: null,
        storeName: "One Star",
        contactEmail: null,
        whatsapp: null,
      };
    }),
    // Si la consulta falla se deja el enlace: mejor una página vacía que esconder ofertas reales.
    hasVisibleSaleProducts().catch(() => true),
  ]);
  // SALE sin productos visibles no se muestra en el menú ni en el footer.
  const navigationItems = saleHasProducts ? allNavigationItems : allNavigationItems.filter((item) => !isSaleHref(item.href));
  const footerLinks = saleHasProducts ? storefront.footerLinks : storefront.footerLinks.filter((link) => !isSaleHref(link.href));

  return (
    <html lang="es" className="h-full antialiased" suppressHydrationWarning>
      <body className="min-h-full flex flex-col bg-white text-[#1C1C1C] dark:bg-[#0f0f0f] dark:text-[#f5f5f7] transition-colors duration-300">
        <Script id="store-intro" strategy="beforeInteractive" nonce={nonce}>
          {STORE_INTRO_SCRIPT}
        </Script>
        <StoreIntro />
        <a href="#contenido-principal" className="skip-link print:hidden">
          Saltar al contenido principal
        </a>
        <Providers nonce={nonce}>
          <ShippingRatesProvider
            rates={storefront.shipping}
            shippingMethods={storefront.shippingMethods}
            giftCardValidityMonths={storefront.giftCardValidityMonths}
            deliveryMinDays={storefront.deliveryMinDays}
            deliveryMaxDays={storefront.deliveryMaxDays}
            expressDeliveryMinDays={storefront.expressDeliveryMinDays}
            expressDeliveryMaxDays={storefront.expressDeliveryMaxDays}
            pickupReadyMinDays={storefront.pickupReadyMinDays}
            pickupReadyMaxDays={storefront.pickupReadyMaxDays}
          >
          {metaPixel && <MetaPixel pixelId={metaPixel.pixelId} />}
          <GoogleTagManager gtmId={process.env.NEXT_PUBLIC_GTM_ID || process.env.GTM_CONTAINER_ID || null} />
          <GoogleAnalytics
            measurementId={process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID || process.env.GA_MEASUREMENT_ID || null}
            googleAdsId={process.env.NEXT_PUBLIC_GOOGLE_ADS_ID || process.env.GOOGLE_ADS_ID || null}
          />
          <MicrosoftClarity projectId={process.env.NEXT_PUBLIC_CLARITY_ID || process.env.CLARITY_PROJECT_ID || null} />
          <WebAnalytics />
          <CookieBanner />
          <PublicSiteFrame
            items={navigationItems}
            banner={topBanner}
            logos={primaryLogos}
            config={headerConfig}
            chatEnabled={storefront.chatEnabled}
            chatWelcome={storefront.chatWelcome}
            footerLinks={footerLinks}
            bottomNav={storefront.bottomNav}
            storeName={storefront.storeName}
            contactEmail={storefront.contactEmail}
            whatsapp={storefront.whatsapp}
          >
            {children}
          </PublicSiteFrame>
          </ShippingRatesProvider>
        </Providers>
      </body>

    </html>
  );
}
