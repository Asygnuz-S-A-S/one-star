import { describe, expect, it } from "vitest"

import { buildVocabulary, closestWord, correctQueryTypos, editDistance } from "../search-typos"

const vocabulary = buildVocabulary([
  "TENIS VANS ULTRARANGE 2.0 SE CARAMELO",
  "TENIS ON CLOUDSURFER NEXT HOMBRE NEGRO",
  "TENIS HOKA CLIFTON 10 MUJER BLANCO",
  "TENIS CONVERSE CHUCK 70 PLATAFORMA",
  "Skechers",
])

describe("search-typos", () => {
  it("mide la distancia contando letras cruzadas como un solo error", () => {
    expect(editDistance("vans", "vans")).toBe(0)
    expect(editDistance("vasn", "vans")).toBe(1)
    expect(editDistance("clifton", "clifon")).toBe(1)
    expect(editDistance("ultrarage", "ultrarange")).toBe(1)
    expect(editDistance("abc", "xyz")).toBe(3)
    expect(editDistance("corto", "muchisimo mas largo", 2)).toBe(3)
    expect(editDistance("abcdef", "uvwxyz", 1)).toBe(2)
  })

  it("arma el vocabulario sin tildes, en minúscula y sin palabras cortas", () => {
    const v = buildVocabulary(["Plataforma Café 2.0 SE"])
    expect(v.has("plataforma")).toBe(true)
    expect(v.has("cafe")).toBe(true)
    expect(v.has("se")).toBe(false)
  })

  it("busca la palabra más parecida dentro del margen permitido", () => {
    expect(closestWord("clodsurfer", vocabulary)).toBe("cloudsurfer")
    expect(closestWord("clifon", vocabulary)).toBe("clifton")
    expect(closestWord("sketchers", vocabulary)).toBe("skechers")
    expect(closestWord("zzzzzz", vocabulary)).toBeNull()
    expect(closestWord("vns", vocabulary)).toBeNull() // palabras de menos de 4 letras no se corrigen
  })

  it("corrige solo las palabras que no existen en el catálogo", () => {
    expect(correctQueryTypos("ultrarage caramelo", vocabulary)).toEqual({ q: "ultrarange caramelo", changed: true })
    expect(correctQueryTypos("clodsurfer negro", vocabulary)).toEqual({ q: "cloudsurfer negro", changed: true })
    expect(correctQueryTypos("chuck 70", vocabulary)).toEqual({ q: "chuck 70", changed: false })
    expect(correctQueryTypos("plataf", vocabulary)).toEqual({ q: "plataf", changed: false }) // comienzo de una palabra
    expect(correctQueryTypos("530", vocabulary)).toEqual({ q: "530", changed: false })
  })

  it("sin vocabulario no cambia nada", () => {
    expect(correctQueryTypos("clodsurfer", new Set())).toEqual({ q: "clodsurfer", changed: false })
  })
})
