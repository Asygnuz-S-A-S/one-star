/**
 * Correcciones de cómo escribe la gente por WhatsApp antes de buscar en el catálogo:
 * marcas mal escritas o abreviadas ("vasn", "nb", "comverse") y modelos escritos de otra forma
 * ("old school", "ultra range"). Solo cambia lo que reconoce; el resto del texto queda igual.
 */

/** Forma en que se escribe cada marca en el catálogo (nombre de la marca en la tienda). */
export const CATALOG_BRANDS = ["Vans", "Converse", "Skechers", "Hoka", "New Balance", "On"] as const

/** Variantes y errores frecuentes de cada marca (sin tildes, en minúscula) → marca del catálogo. */
const BRAND_ALIASES: Record<string, (typeof CATALOG_BRANDS)[number]> = {
  vans: "Vans", vanz: "Vans", vasn: "Vans", bans: "Vans", vnas: "Vans",
  converse: "Converse", convers: "Converse", comverse: "Converse", converce: "Converse", conveerse: "Converse", convrse: "Converse",
  skechers: "Skechers", sketchers: "Skechers", skecher: "Skechers", squechers: "Skechers", skechert: "Skechers", eskechers: "Skechers", skeckers: "Skechers",
  hoka: "Hoka", hokas: "Hoka", joka: "Hoka", hooka: "Hoka", jokas: "Hoka", hokka: "Hoka",
  nb: "New Balance", newbalance: "New Balance", "new balance": "New Balance", "new balanc": "New Balance", "niu balance": "New Balance",
}

/** Modelos y palabras que se escriben de varias formas → como aparecen en los nombres del catálogo. */
const MODEL_ALIASES: Array<[RegExp, string]> = [
  [/\bold\s*s(?:c)?h?ool\b|\boldskool\b/g, "old skool"],
  [/\bknu\s*s(?:c)?h?ool\b|\bknuskool\b|\bknu\s*school\b/g, "knu skool"],
  [/\bultra\s*range\b|\bultrarange\b|\bultrarrange\b|\bultrarage\b/g, "ultrarange"],
  [/\brun\s*star\b|\brunstar\b/g, "run star"],
  [/\ball\s*star\b|\ballstar\b/g, "all star"],
  [/\bchuck\s*70s?\b|\bchuck\s*taylor\s*70s?\b/g, "chuck 70"],
  [/\bsk8\s*hi\b|\bsk8hi\b|\bskate\s*hi\b/g, "sk8"],
  [/\bslip\s*on\b|\bslipon\b/g, "slip on"],
]

export interface AliasedQuery {
  q: string
  brand?: string
}

function stripAccents(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "")
}

/** Marca del catálogo para un texto escrito por el cliente, o undefined si no la reconoce. */
export function resolveBrandAlias(text: string | undefined): string | undefined {
  if (!text) return undefined
  const key = stripAccents(text).toLowerCase().trim().replace(/\s+/g, " ")
  if (!key) return undefined
  const direct = BRAND_ALIASES[key]
  if (direct) return direct
  const exact = CATALOG_BRANDS.find((b) => b.toLowerCase() === key)
  return exact
}

/**
 * Normaliza la búsqueda: corrige modelos escritos de otra forma ("old school" → "old skool") y
 * marcas mal escritas dentro del texto ("vasn ultrarange" → "vans ultrarange", "nb 530" →
 * "new balance 530"). La marca se deja en el texto: el catálogo también busca por marca.
 * Una marca que llega en `brand` se corrige igual ("vasn" → "Vans").
 */
export function applySearchAliases(q: string | undefined, brand?: string): AliasedQuery {
  let text = stripAccents(q ?? "").toLowerCase().replace(/\s+/g, " ").trim()
  for (const [pattern, replacement] of MODEL_ALIASES) text = text.replace(pattern, replacement)
  text = text.replace(/\b(niu balance|new balanc)\b/g, "new balance")

  const words = text
    .split(" ")
    .filter(Boolean)
    .map((word) => {
      const alias = BRAND_ALIASES[word]
      return alias ? alias.toLowerCase() : word
    })

  const resolvedBrand = brand ? resolveBrandAlias(brand) ?? brand.trim() : undefined
  return { q: words.join(" "), ...(resolvedBrand ? { brand: resolvedBrand } : {}) }
}
