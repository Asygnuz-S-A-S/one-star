import { describe, expect, it } from "vitest"
import { PRODUCT_PHOTO_SCALE, productPhotoClassName, productPhotoSrc } from "../product-photo"
import { PLACEHOLDER_IMAGE_URL } from "../product-image"

describe("productPhotoSrc", () => {
  it("recorta al borde las fotos de Cloudinary", () => {
    expect(productPhotoSrc("https://res.cloudinary.com/demo/image/upload/v1/one-star/productos/a.jpg")).toBe(
      "https://res.cloudinary.com/demo/image/upload/e_trim:20/v1/one-star/productos/a.jpg"
    )
  })

  it("deja intactas las fotos de Cloudflare, que ya vienen recortadas", () => {
    const url = "https://fotos-onestar.fotos-onestar.workers.dev/h/1171929-VWN_2.webp"
    expect(productPhotoSrc(url)).toBe(url)
  })

  it("no vuelve a recortar una foto que ya trae e_trim", () => {
    const url = "https://res.cloudinary.com/demo/image/upload/e_trim:20/v1/one-star/productos/a.jpg"
    expect(productPhotoSrc(url)).toBe(url)
  })

  it("usa el placeholder cuando no hay foto", () => {
    expect(productPhotoSrc(undefined)).toBe(PLACEHOLDER_IMAGE_URL)
    expect(productPhotoSrc(null)).toBe(PLACEHOLDER_IMAGE_URL)
    expect(productPhotoSrc("")).toBe(PLACEHOLDER_IMAGE_URL)
    expect(productPhotoSrc(PLACEHOLDER_IMAGE_URL)).toBe(PLACEHOLDER_IMAGE_URL)
  })
})

describe("productPhotoClassName", () => {
  it("contiene la foto, la centra y la funde con el fondo", () => {
    const className = productPhotoClassName("gallery")
    expect(className).toContain("object-contain")
    expect(className).toContain("object-center")
    expect(className).toContain("mix-blend-multiply")
    expect(className).toContain(PRODUCT_PHOTO_SCALE.gallery)
  })

  it("nunca agranda la foto: toda escala es menor a 1 para que no se corte", () => {
    for (const scale of Object.values(PRODUCT_PHOTO_SCALE)) {
      const value = Number(scale.match(/^scale-\[(\d*\.?\d+)\]$/)?.[1])
      expect(value).toBeGreaterThan(0.6)
      expect(value).toBeLessThan(1)
    }
  })

  it("usa la escala de cada tamaño", () => {
    expect(productPhotoClassName("thumb")).toContain(PRODUCT_PHOTO_SCALE.thumb)
    expect(productPhotoClassName("card")).toContain(PRODUCT_PHOTO_SCALE.card)
  })
})
