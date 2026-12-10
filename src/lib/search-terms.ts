/** Palabras que no describen el producto y harían fallar la búsqueda si se exigieran. */
const STOP_WORDS = new Set([
  "de", "del", "la", "las", "el", "los", "un", "una", "unos", "unas", "para", "con", "que", "en", "por",
  "me", "mi", "quiero", "busco", "tienen", "tiene", "hay", "color", "par", "modelo", "referencia", "ref",
  "zapato", "zapatos", "zapatilla", "zapatillas", "calzado",
])

/** Sinónimos que la gente escribe y que no aparecen en los nombres del catálogo. */
const SYNONYMS: Record<string, string> = {
  dama: "mujer",
  damas: "mujer",
  caballero: "hombre",
  caballeros: "hombre",
  tennis: "tenis",
}

/** Después de estas palabras viene una talla ("talla 38"), que no está en el nombre del producto. */
const SIZE_MARKERS = new Set(["talla", "tallas", "size", "numero", "num"])

/**
 * Parte la búsqueda en palabras para que "converse negro" encuentre
 * "TENIS CONVERSE ... NEGROS": cada palabra debe aparecer en algún campo,
 * en cualquier orden. La búsqueda compara por "contiene", así que se recorta
 * el final de cada palabra para que coincidan las variantes:
 * - plurales: "negros" → "negro".
 * - masculino y femenino: "negro" y "negra" → "negr"; "blanco" y "blanca" → "blanc".
 * Se ignoran palabras de relleno ("de", "para", "zapatos") y la talla escrita
 * después de "talla", que no forma parte del nombre del producto.
 */
export function searchTerms(q: string): string[] {
  const raw = q
    .toLowerCase()
    .split(/[\s,.;/]+/)
    .map((w) => w.trim())
    .filter(Boolean)

  const words: string[] = []
  for (let i = 0; i < raw.length; i++) {
    const word = SYNONYMS[raw[i]] ?? raw[i]
    if (SIZE_MARKERS.has(word)) {
      if (/^\d+([.,]\d+)?$/.test(raw[i + 1] ?? "")) i++
      continue
    }
    if (word.length <= 1 || STOP_WORDS.has(word)) continue
    words.push(stem(word))
  }
  return [...new Set(words)].slice(0, 8)
}

function stem(word: string): string {
  let w = word.length > 4 ? word.replace(/(es|s)$/, "") : word
  // Número de modelo con letra (p. ej. "70s", "2002r") o palabra corta: se deja igual.
  if (w.length >= 4 && /[a-z]$/.test(w) && !/\d/.test(w)) w = w.replace(/[oa]$/, "")
  return w
}
