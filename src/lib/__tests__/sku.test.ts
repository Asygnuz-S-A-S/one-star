import { describe, test, it, expect } from "vitest"
import { parseSku, DEFAULT_SIZE, getDisplaySku, converseStoreBaseSku, replaceSkuBase } from "../sku"

describe("parseSku", () => {
  describe("formato MODELO-COLOR_TALLA (catálogo de calzado)", () => {
    test("agrupa por modelo y color, y extrae la talla tras el guion bajo", () => {
      expect(parseSku("1162011-BWHT_10")).toEqual({ baseSku: "1162011-BWHT", size: "10" })
    })

    test("conserva las tallas decimales", () => {
      expect(parseSku("1155111-MVR_10.5")).toEqual({ baseSku: "1155111-MVR", size: "10.5" })
    })

    test("separa dos colores del mismo modelo en productos distintos", () => {
      const negro = parseSku("1162011-BWHT_9")
      const gris = parseSku("1162011-GCTC_9")
      expect(negro.baseSku).not.toBe(gris.baseSku)
      expect(negro.size).toBe(gris.size)
    })

    test("soporta tallas no numéricas", () => {
      expect(parseSku("10018568-0A2_U")).toEqual({ baseSku: "10018568-0A2", size: "U" })
    })
  })

  describe("formato MODELO-TALLA", () => {
    test("usa el primer guion como separador", () => {
      expect(parseSku("NB574AZ-38")).toEqual({ baseSku: "NB574AZ", size: "38" })
    })

    test("mantiene el resto del código como talla", () => {
      expect(parseSku("M7652-3.5")).toEqual({ baseSku: "M7652", size: "3.5" })
    })
  })

  describe("productos sin variantes", () => {
    test("un código sin separadores queda como talla única", () => {
      expect(parseSku("ZAPATO")).toEqual({ baseSku: "ZAPATO", size: DEFAULT_SIZE })
    })

    test("un guion final no genera una talla vacía", () => {
      expect(parseSku("M7652-")).toEqual({ baseSku: "M7652-", size: DEFAULT_SIZE })
    })

    test("un guion bajo final no genera una talla vacía", () => {
      expect(parseSku("1162011-BWHT_")).toEqual({ baseSku: "1162011-BWHT", size: DEFAULT_SIZE })
    })

    test("ignora los espacios alrededor del código", () => {
      expect(parseSku("  NB574AZ-38  ")).toEqual({ baseSku: "NB574AZ", size: "38" })
    })
  })
})

describe("getDisplaySku", () => {
  const variants = [
    { sku: "VN000E89YS5_4", color: "Negro", size: "4" },
    { sku: "VN000E89YS5_4.5", color: "Negro", size: "4.5" },
    { sku: "VN000BEIGE_5", color: "Beige", size: "5" },
  ]

  it("muestra la referencia del color cuando no hay talla elegida", () => {
    expect(getDisplaySku(variants, "Negro", null)).toBe("VN000E89YS5")
    expect(getDisplaySku(variants, "Beige", undefined)).toBe("VN000BEIGE")
  })

  it("muestra el SKU completo de la talla elegida", () => {
    expect(getDisplaySku(variants, "Negro", "4.5")).toBe("VN000E89YS5_4.5")
  })

  it("usa la primera variante si el color no coincide y devuelve null sin variantes", () => {
    expect(getDisplaySku(variants, "Rojo", null)).toBe("VN000E89YS5")
    expect(getDisplaySku([], "Negro", null)).toBeNull()
  })
})

describe("converseStoreBaseSku", () => {
  it("a una referencia Converse de Mekano le agrega la C de la tienda", () => {
    expect(converseStoreBaseSku("1J793", "Converse")).toBe("1J793C")
    expect(converseStoreBaseSku(" A17859 ", "CONVERSE")).toBe("A17859C")
  })

  it("no cambia referencias que ya terminan en C", () => {
    expect(converseStoreBaseSku("1J793C", "Converse")).toBeNull()
    expect(converseStoreBaseSku("a17859c", "Converse")).toBeNull()
  })

  it("no aplica a otras marcas ni a referencias vacías", () => {
    expect(converseStoreBaseSku("221121NVY", "Skechers")).toBeNull()
    expect(converseStoreBaseSku("", "Converse")).toBeNull()
    expect(converseStoreBaseSku("1J793", null)).toBeNull()
  })
})

describe("replaceSkuBase", () => {
  it("cambia la referencia y conserva la talla", () => {
    expect(replaceSkuBase("1J793_9", "1J793", "1J793C")).toBe("1J793C_9")
    expect(replaceSkuBase("1J793", "1J793", "1J793C")).toBe("1J793C")
  })

  it("deja igual un SKU que no empieza por esa referencia", () => {
    expect(replaceSkuBase("M9160_9", "1J793", "1J793C")).toBe("M9160_9")
  })
})
