/** Enlace wa.me a partir del número guardado en la configuración. `null` si no hay un número usable. */
export function buildWhatsappUrl(number: string | null | undefined, message: string): string | null {
  const digits = (number ?? "").replace(/\D/g, "")
  if (digits.length < 7) return null
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`
}

/**
 * Enlace wa.me para el celular de un cliente colombiano. El checkout guarda el
 * número sin indicativo (3001234567): se antepone el 57. Si ya viene con él
 * (573001234567) no se duplica. `null` si no hay un número usable.
 */
export function buildColombiaWhatsappUrl(phone: string | null | undefined, message: string): string | null {
  const digits = (phone ?? "").replace(/\D/g, "")
  if (digits.length < 7) return null
  const international = digits.length === 12 && digits.startsWith("57") ? digits : `57${digits}`
  return `https://wa.me/${international}?text=${encodeURIComponent(message)}`
}
