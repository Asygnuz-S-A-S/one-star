import { describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"

vi.mock("next/image", () => ({
  default: ({ src, alt, className }: { src: string; alt: string; className?: string }) => <img src={src} alt={alt} className={className} />,
}))

import ProductGallery from "../ProductGallery"

const images = [
  { id: "a", url: "/a.jpg", alt: "Vista lateral", position: 0 },
  { id: "b", url: "/b.jpg", alt: "Vista superior", position: 1 },
]

describe("ProductGallery", () => {
  it("arranca sin zoom y con cursor de lupa para ampliar con un clic", () => {
    const html = renderToStaticMarkup(<ProductGallery images={images as never} />)
    expect(html).toContain('data-zoomed="false"')
    expect(html).toContain("cursor-zoom-in")
  })

  it("solo muestra la foto activa (ya no cambia al pasar el mouse)", () => {
    const html = renderToStaticMarkup(<ProductGallery images={images as never} />)
    expect(html).toMatch(/alt="Vista lateral" class="[^"]*opacity-100/)
    expect(html).toMatch(/alt="Vista superior" class="[^"]*opacity-0/)
  })

  it("nunca agranda las fotos: la principal y las miniaturas usan una escala menor a 1", () => {
    const html = renderToStaticMarkup(<ProductGallery images={images as never} />)
    // scale-105 y scale-[1.35] cortaban punta y talón de las fotos recortadas al ras (Cloudflare).
    expect(html).not.toMatch(/<img[^>]*class="[^"]*(scale-105|scale-\[1\.\d+\])/)
    expect(html).toMatch(/alt="Vista lateral" class="[^"]*scale-\[0\.86\]/)
    expect(html).toMatch(/alt="" class="[^"]*scale-\[0\.8\]/)
  })

  it("recorta al borde las fotos de Cloudinary y deja igual las de Cloudflare", () => {
    const html = renderToStaticMarkup(
      <ProductGallery
        images={[
          { id: "c", url: "https://res.cloudinary.com/demo/image/upload/v1/one-star/productos/c.jpg", alt: "Cloudinary", position: 0 },
          { id: "d", url: "https://fotos-onestar.fotos-onestar.workers.dev/h/1171929-VWN_2.webp", alt: "Cloudflare", position: 1 },
        ] as never}
      />
    )
    expect(html).toContain("https://res.cloudinary.com/demo/image/upload/e_trim:20/v1/one-star/productos/c.jpg")
    expect(html).toContain("https://fotos-onestar.fotos-onestar.workers.dev/h/1171929-VWN_2.webp")
  })
})
