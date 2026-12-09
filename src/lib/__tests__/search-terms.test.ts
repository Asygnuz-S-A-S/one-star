import { describe, expect, it } from "vitest"
import { searchTerms } from "../search-terms"

describe("searchTerms", () => {
  it("parte varias palabras y recorta plurales", () => {
    expect(searchTerms("Converse  Negros")).toEqual(["converse", "negr"])
    expect(searchTerms("tenis negros")).toEqual(["teni", "negr"])
  })
  it("ignora letras sueltas, duplicados y vacíos", () => {
    expect(searchTerms(" a hoka hoka ")).toEqual(["hok"])
    expect(searchTerms("   ")).toEqual([])
  })
  it("encuentra igual masculino y femenino", () => {
    expect(searchTerms("converse negro")).toEqual(searchTerms("converse negra"))
    expect(searchTerms("vans blancas")).toEqual(searchTerms("vans blanco"))
    expect(searchTerms("bota")).toEqual(searchTerms("botas"))
  })
  it("cada término sigue contenido en la palabra original", () => {
    for (const word of ["negra", "blancos", "botas", "plataforma", "hoka", "rojo", "skechers"]) {
      const [term] = searchTerms(word)
      expect(word).toContain(term)
    }
  })
  it("no recorta números de modelo", () => {
    expect(searchTerms("chuck 70s")).toEqual(["chuck", "70s"])
    expect(searchTerms("new balance 530")).toEqual(["new", "balance", "530"])
    expect(searchTerms("2002r")).toEqual(["2002r"])
  })
  it("quita palabras de relleno y la talla que va después de 'talla'", () => {
    expect(searchTerms("zapatos de vans para dama talla 38")).toEqual(["vans", "mujer"])
    expect(searchTerms("quiero unos converse talla 7.5")).toEqual(["converse"])
  })
})
