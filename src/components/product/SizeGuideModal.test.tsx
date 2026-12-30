import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import SizeGuideModal from "./SizeGuideModal"

describe("SizeGuideModal", () => {
  it("con imagen de la marca la muestra a todo el ancho y ofrece ampliarla, sin un segundo scroll", () => {
    const html = renderToStaticMarkup(
      <SizeGuideModal isOpen onClose={() => {}} brand={{ name: "Vans", sizeGuideImageUrl: "https://res.cloudinary.com/demo/tallas-vans.png" }} />
    )
    expect(html).toContain("Ampliar la guía de tallas")
    expect(html).toContain("tallas-vans.png")
    expect(html).not.toContain("max-h-[60vh]")
  })

  it("sin imagen de la marca muestra la tabla estándar", () => {
    const html = renderToStaticMarkup(<SizeGuideModal isOpen onClose={() => {}} brand={{ name: "Vans" }} />)
    expect(html).toContain("CM (Centímetros)")
    expect(html).not.toContain("Ampliar la guía de tallas")
  })

  it("una referencia con guía propia muestra solo esa tabla, sin pestañas y con su nota", () => {
    const html = renderToStaticMarkup(
      <SizeGuideModal
        isOpen
        onClose={() => {}}
        initialGender="UNISEX"
        brand={{
          name: "Converse",
          sizeGuideImageUrl: "https://res.cloudinary.com/demo/converse-general.png",
          sizeGuideNote: "Nota de la marca",
          referenceGuide: { name: "Guía de tallas Converse One Star", imageUrl: "https://res.cloudinary.com/demo/one-star.png", note: "Calza grande" },
        }}
      />
    )
    expect(html).toContain("Guía de Tallas — Guía de tallas Converse One Star")
    expect(html).toContain("one-star.png")
    expect(html).not.toContain("converse-general.png")
    expect(html).toContain("Esta referencia tiene su propia tabla")
    expect(html).not.toContain(">Hombre<")
    expect(html).toContain("Calza grande")
    expect(html).not.toContain("Nota de la marca")
  })

  it("un producto unisex abre en la pestaña Unisex con la guía general de la marca", () => {
    const html = renderToStaticMarkup(
      <SizeGuideModal
        isOpen
        onClose={() => {}}
        initialGender="UNISEX"
        brand={{ name: "Converse", sizeGuideImageUrl: "https://res.cloudinary.com/demo/unisex.png", sizeGuideMenUrl: "https://res.cloudinary.com/demo/hombre.png" }}
      />
    )
    expect(html).toContain(">Unisex<")
    expect(html).toContain("unisex.png")
    expect(html).not.toContain("hombre.png")
  })

  it("un producto de mujer no muestra la pestaña Unisex", () => {
    const html = renderToStaticMarkup(
      <SizeGuideModal
        isOpen
        onClose={() => {}}
        initialGender="MUJER"
        brand={{ name: "Converse", sizeGuideImageUrl: "https://res.cloudinary.com/demo/unisex.png", sizeGuideWomenUrl: "https://res.cloudinary.com/demo/mujer.png" }}
      />
    )
    expect(html).not.toContain(">Unisex<")
    expect(html).toContain("mujer.png")
  })

  it("un producto unisex de una marca sin guía general usa la tabla de hombre", () => {
    const html = renderToStaticMarkup(<SizeGuideModal isOpen onClose={() => {}} initialGender="UNISEX" brand={{ name: "Vans" }} />)
    expect(html).not.toContain(">Unisex<")
    expect(html).toContain("38.5")
  })
})
