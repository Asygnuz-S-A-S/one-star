/**
 * Corrección de errores de escritura contra el vocabulario del catálogo.
 * Cada palabra de la búsqueda que no existe en los nombres de los productos publicados se cambia
 * por la palabra del catálogo más parecida, si está a 1 letra (palabras de 4 a 6 letras) o a 2
 * (palabras de 7 o más). Números, tallas y palabras cortas no se tocan.
 * Ejemplos: "ultrarage" → "ultrarange", "clodsurfer" → "cloudsurfer", "pistacho" se queda igual si existe.
 */

/** Distancia de Damerau-Levenshtein (inserción, borrado, cambio y letras cruzadas). */
export function editDistance(a: string, b: string, max = Infinity): number {
  if (a === b) return 0
  if (Math.abs(a.length - b.length) > max) return max + 1
  const rows = a.length + 1
  const cols = b.length + 1
  const d: number[][] = Array.from({ length: rows }, () => new Array<number>(cols).fill(0))
  for (let i = 0; i < rows; i++) d[i][0] = i
  for (let j = 0; j < cols; j++) d[0][j] = j
  for (let i = 1; i < rows; i++) {
    let rowMin = Infinity
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let v = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2][j - 2] + 1)
      d[i][j] = v
      if (v < rowMin) rowMin = v
    }
    if (rowMin > max) return max + 1
  }
  return d[a.length][b.length]
}

function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
}

/** Palabras distintas (sin tildes, en minúscula, de 3 letras o más) que aparecen en los textos dados. */
export function buildVocabulary(texts: readonly string[]): Set<string> {
  const vocabulary = new Set<string>()
  for (const text of texts) {
    for (const word of normalize(text).split(/[^a-z0-9]+/)) {
      if (word.length >= 3) vocabulary.add(word)
    }
  }
  return vocabulary
}

function maxDistanceFor(word: string): number {
  if (word.length < 4) return 0
  return word.length >= 7 ? 2 : 1
}

/** La palabra del vocabulario más parecida, o null si ninguna está dentro de la distancia permitida. */
export function closestWord(word: string, vocabulary: ReadonlySet<string>): string | null {
  const max = maxDistanceFor(word)
  if (max === 0) return null
  let best: string | null = null
  let bestDistance = max + 1
  for (const candidate of vocabulary) {
    if (Math.abs(candidate.length - word.length) > max) continue
    const distance = editDistance(word, candidate, max)
    // En empate gana la palabra que empieza igual: la gente suele acertar el comienzo.
    if (distance < bestDistance || (distance === bestDistance && best && candidate[0] === word[0] && best[0] !== word[0])) {
      best = candidate
      bestDistance = distance
    }
  }
  return bestDistance <= max ? best : null
}

/**
 * Corrige cada palabra de la búsqueda que no está en el vocabulario.
 * Devuelve el texto corregido y si cambió algo.
 */
export function correctQueryTypos(q: string, vocabulary: ReadonlySet<string>): { q: string; changed: boolean } {
  if (vocabulary.size === 0) return { q, changed: false }
  let changed = false
  const words = normalize(q).split(/\s+/).filter(Boolean).map((word) => {
    if (/\d/.test(word) || vocabulary.has(word)) return word
    // Una palabra que ya es el comienzo de una del catálogo ("negr", "plataf") no es un error.
    for (const candidate of vocabulary) if (candidate.startsWith(word) && word.length >= 4) return word
    const fixed = closestWord(word, vocabulary)
    if (fixed && fixed !== word) {
      changed = true
      return fixed
    }
    return word
  })
  return { q: words.join(" "), changed }
}
