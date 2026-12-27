import { describe, expect, it } from "vitest"
import cloudinaryLoader, { productCutoutUrl, productFrameUrl, withoutCutout } from "../cloudinary-loader"

describe("productFrameUrl", () => {
  const src = "https://res.cloudinary.com/demo/image/upload/v1/one-star/productos/DSC00204_EDITADA.jpg"

  it("recorta el blanco sobrante antes de que el loader escale", () => {
    const framed = productFrameUrl(src)
    expect(framed).toBe("https://res.cloudinary.com/demo/image/upload/e_trim:20/v1/one-star/productos/DSC00204_EDITADA.jpg")
    expect(cloudinaryLoader({ src: framed, width: 640 })).toBe(
      "https://res.cloudinary.com/demo/image/upload/e_trim:20/f_auto,q_auto,w_640/v1/one-star/productos/DSC00204_EDITADA.jpg"
    )
  })

  it("no toca rutas locales, otras URLs ni fotos ya recortadas", () => {
    expect(productFrameUrl("/placeholder-product.svg")).toBe("/placeholder-product.svg")
    expect(productFrameUrl("https://images.unsplash.com/photo-1")).toBe("https://images.unsplash.com/photo-1")
    expect(productFrameUrl(productFrameUrl(src))).toBe(productFrameUrl(src))
    const cutout = productCutoutUrl(src)
    expect(productFrameUrl(cutout)).toBe(cutout)
  })
})

describe("cloudinaryLoader", () => {
  it("transforma URLs de Cloudinary insertando f_auto,q_auto,w_{width} tras /image/upload/", () => {
    const original = "https://res.cloudinary.com/onestar/image/upload/v1234567/products/chuck-taylor.jpg"
    const result = cloudinaryLoader({ src: original, width: 640 })
    expect(result).toBe(
      "https://res.cloudinary.com/onestar/image/upload/f_auto,q_auto,w_640/v1234567/products/chuck-taylor.jpg"
    )
  })

  it("funciona con URLs de Cloudinary sin versión", () => {
    const original = "https://res.cloudinary.com/onestar/image/upload/products/sample.png"
    const result = cloudinaryLoader({ src: original, width: 320 })
    expect(result).toBe(
      "https://res.cloudinary.com/onestar/image/upload/f_auto,q_auto,w_320/products/sample.png"
    )
  })

  it("reemplaza transformaciones de ancho previas generadas por el loader", () => {
    const transformed =
      "https://res.cloudinary.com/onestar/image/upload/f_auto,q_auto,w_640/v1234567/products/chuck-taylor.jpg"
    const result = cloudinaryLoader({ src: transformed, width: 1080 })
    expect(result).toBe(
      "https://res.cloudinary.com/onestar/image/upload/f_auto,q_auto,w_1080/v1234567/products/chuck-taylor.jpg"
    )
  })

  it("deja intactas las rutas locales", () => {
    const local = "/placeholder-product.svg"
    expect(cloudinaryLoader({ src: local, width: 400 })).toBe(local)
  })

  it("deja intactas URLs externas que no son de Cloudinary", () => {
    const unsplash = "https://images.unsplash.com/photo-1542291026-7eec264c27ff"
    expect(cloudinaryLoader({ src: unsplash, width: 800 })).toBe(unsplash)

    const nike = "https://static.nike.com/a/images/t_PDP_1280_v1/f_auto,q_auto:eco/sample.jpg"
    expect(cloudinaryLoader({ src: nike, width: 500 })).toBe(nike)
  })
})

describe("productCutoutUrl", () => {
  const src = "https://res.cloudinary.com/demo/image/upload/v1/one-star/productos/A18391C_2.jpg"

  it("quita el fondo y recorta antes de que el loader escale", () => {
    const cutout = productCutoutUrl(src)
    expect(cutout).toBe("https://res.cloudinary.com/demo/image/upload/e_background_removal/e_trim/v1/one-star/productos/A18391C_2.jpg")
    expect(cloudinaryLoader({ src: cutout, width: 640 })).toBe(
      "https://res.cloudinary.com/demo/image/upload/e_background_removal/e_trim/f_auto,q_auto,w_640/v1/one-star/productos/A18391C_2.jpg"
    )
  })

  it("no toca otras URLs ni repite el efecto", () => {
    expect(productCutoutUrl("/placeholder-product.svg")).toBe("/placeholder-product.svg")
    expect(productCutoutUrl(productCutoutUrl(src))).toBe(productCutoutUrl(src))
  })
})

describe("withoutCutout", () => {
  it("vuelve a la foto original desde la versión sin fondo y deja igual las demás", () => {
    const src = "https://res.cloudinary.com/demo/image/upload/v1/one-star/productos/hoka.jpg"

    expect(withoutCutout(productCutoutUrl(src))).toBe(src)
    expect(withoutCutout(src)).toBe(src)
  })
})

describe("fotos en Cloudflare", () => {
  const cf = "https://fotos-onestar.fotos-onestar.workers.dev/u/productos/abc123def456.webp"

  it("las funciones de Cloudinary dejan intactas las URLs de Cloudflare", () => {
    expect(cloudinaryLoader({ src: cf, width: 640 })).toBe(cf)
    expect(productCutoutUrl(cf)).toBe(cf)
    expect(productFrameUrl(cf)).toBe(cf)
    expect(withoutCutout(cf)).toBe(cf)
  })
})
