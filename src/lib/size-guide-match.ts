/**
 * Reglas para saber si un producto tiene una guía de tallas propia (modelo SizeGuide).
 * Las referencias se escriben como el código del producto (el de /productos/<código>).
 * Converse usa códigos que terminan en "C" (A16123C) y el equipo a veces los escribe sin ella
 * (A16123): las dos formas se reconocen. No se compara por "empieza por" para que "A2013" no
 * agarre por error A20130C, A20131C, etc.
 */

/** Código en mayúsculas, sin espacios, guiones ni puntos. */
export function normalizeReference(value: string): string {
  return value.toUpperCase().replace(/[\s\-_.]/g, "")
}

/** Parte un texto escrito en el admin (comas, espacios o saltos de línea) en referencias únicas. */
export function parseReferences(text: string): string[] {
  const refs = text
    .split(/[\s,;]+/)
    .map(normalizeReference)
    .filter((ref) => ref.length >= 3)
  return [...new Set(refs)].slice(0, 200)
}

/** Formas equivalentes de una referencia: con y sin la "C" final de Converse. */
export function referenceVariants(ref: string): string[] {
  const code = normalizeReference(ref)
  if (!code) return []
  const withoutC = /\dC$/.test(code) ? code.slice(0, -1) : code
  return [...new Set([code, withoutC, `${withoutC}C`])]
}

/** ¿Alguno de los códigos del producto (slug o SKU base) es una de las referencias? */
export function matchesReferences(productCodes: readonly string[], references: readonly string[]): boolean {
  if (references.length === 0) return false
  const wanted = new Set(references.flatMap(referenceVariants))
  return productCodes.some((code) => {
    const normalized = normalizeReference(code)
    return normalized.length > 0 && wanted.has(normalized)
  })
}
