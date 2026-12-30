import { describe, expect, it } from "vitest"

import { applySearchAliases, resolveBrandAlias } from "../search-aliases"

describe("search-aliases", () => {
  it("corrige marcas mal escritas dentro del texto y las deja en la búsqueda", () => {
    expect(applySearchAliases("vasn ultrarange 2.0")).toEqual({ q: "vans ultrarange 2.0" })
    expect(applySearchAliases("Comverse chuck 70")).toEqual({ q: "converse chuck 70" })
    expect(applySearchAliases("squechers mujer")).toEqual({ q: "skechers mujer" })
    expect(applySearchAliases("jokas clifton")).toEqual({ q: "hoka clifton" })
  })

  it("convierte nb y niu balance en new balance", () => {
    expect(applySearchAliases("nb 530 blancos").q).toBe("new balance 530 blancos")
    expect(applySearchAliases("niu balance 9060").q).toBe("new balance 9060")
  })

  it("normaliza modelos escritos de otra forma", () => {
    expect(applySearchAliases("old school negros").q).toBe("old skool negros")
    expect(applySearchAliases("oldskool").q).toBe("old skool")
    expect(applySearchAliases("knu school").q).toBe("knu skool")
    expect(applySearchAliases("ultra range caramelo").q).toBe("ultrarange caramelo")
    expect(applySearchAliases("runstar hike").q).toBe("run star hike")
    expect(applySearchAliases("allstar").q).toBe("all star")
    expect(applySearchAliases("chuck taylor 70s").q).toBe("chuck 70")
    expect(applySearchAliases("sk8hi").q).toBe("sk8")
    expect(applySearchAliases("slipon").q).toBe("slip on")
  })

  it("quita tildes y espacios de más sin tocar lo que no reconoce", () => {
    expect(applySearchAliases("  Tenis   VÁNS  ").q).toBe("tenis vans")
    expect(applySearchAliases("gorra new era").q).toBe("gorra new era")
    expect(applySearchAliases(undefined).q).toBe("")
  })

  it("corrige la marca que llega aparte y respeta la que no conoce", () => {
    expect(applySearchAliases("530", "nb")).toEqual({ q: "530", brand: "New Balance" })
    expect(applySearchAliases("old skool", "vasn")).toEqual({ q: "old skool", brand: "Vans" })
    expect(applySearchAliases("cloudsurfer", "On")).toEqual({ q: "cloudsurfer", brand: "On" })
    expect(applySearchAliases("gorra", " New Era ")).toEqual({ q: "gorra", brand: "New Era" })
  })

  it("resuelve la marca del catálogo o nada", () => {
    expect(resolveBrandAlias("SKETCHERS")).toBe("Skechers")
    expect(resolveBrandAlias("new  balance")).toBe("New Balance")
    expect(resolveBrandAlias("hoka")).toBe("Hoka")
    expect(resolveBrandAlias("on")).toBe("On")
    expect(resolveBrandAlias("adidas")).toBeUndefined()
    expect(resolveBrandAlias("  ")).toBeUndefined()
    expect(resolveBrandAlias(undefined)).toBeUndefined()
  })
})
