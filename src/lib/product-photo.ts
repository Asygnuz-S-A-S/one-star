import { productFrameUrl } from "./cloudinary-loader"
import { PLACEHOLDER_IMAGE_URL } from "./product-image"

/**
 * Encuadre único de las fotos de producto en toda la tienda (ficha, tarjetas, carrito,
 * checkout, vistos recientemente, cuenta…).
 *
 * Las fotos llegan de dos lados:
 * - Cloudinary: con margen blanco alrededor. `productFrameUrl` lo recorta (e_trim).
 * - Cloudflare (fotos-onestar, desde dic. 2026): ya vienen recortadas al ras del producto.
 *
 * Con las dos recortadas al borde, una escala MENOR a 1 deja el mismo margen en todas: ningún
 * tenis se corta y todos se ven del mismo tamaño. Agrandar la foto (escala mayor a 1) la corta.
 */
export type ProductPhotoSize = "gallery" | "card" | "thumb"

/** Escala por tamaño de vista. Clases completas para que Tailwind las detecte. */
export const PRODUCT_PHOTO_SCALE: Record<ProductPhotoSize, string> = {
  /** Foto principal de la ficha y escenarios grandes: el producto grande pero completo. */
  gallery: "scale-[0.86]",
  /** Tarjetas del catálogo y vistos recientemente. */
  card: "scale-[0.78]",
  /** Miniaturas (galería, carrito, checkout, colores, pedidos). */
  thumb: "scale-[0.8]",
}

/** URL de la foto lista para mostrarse: recortada al borde, o el placeholder si no hay foto. */
export function productPhotoSrc(src: string | null | undefined): string {
  if (!src) return PLACEHOLDER_IMAGE_URL
  if (src === PLACEHOLDER_IMAGE_URL) return src
  return productFrameUrl(src)
}

/**
 * Clases del encuadre: contenida, centrada, con la escala del tamaño y fundida con el fondo
 * (las fotos traen fondo blanco; multiply lo funde con el gris del contenedor).
 */
export function productPhotoClassName(size: ProductPhotoSize): string {
  return `object-contain object-center ${PRODUCT_PHOTO_SCALE[size]} mix-blend-multiply dark:mix-blend-normal`
}
