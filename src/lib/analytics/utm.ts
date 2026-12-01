/**
 * Normaliza un valor UTM que sirve de llave de agrupación (source, medium,
 * campaign, utm_id): minúsculas y espacios colapsados. Sin esto `Cyber_Monday`
 * y `cyber_monday` quedan como dos campañas distintas en el panel.
 *
 * NO se usa para `utm_content` ni `utm_term`: pueden llevar ids sensibles a
 * mayúsculas y se guardan tal cual llegan.
 */
export function normalizeUtmValue(value: string | null | undefined): string | null {
  if (!value) return null
  const normalized = value.toLowerCase().replace(/\s+/g, " ").trim()
  return normalized.length > 0 ? normalized : null
}
