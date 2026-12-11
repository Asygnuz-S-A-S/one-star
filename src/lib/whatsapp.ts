/** Enlace wa.me a partir del número guardado en la configuración. `null` si no hay un número usable. */
export function buildWhatsappUrl(number: string | null | undefined, message: string): string | null {
  const digits = (number ?? "").replace(/\D/g, "")
  if (digits.length < 7) return null
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`
}

/**
 * Enlace wa.me para el teléfono de un cliente. El checkout guarda el celular sin
 * indicativo (3001234567): solo a un celular colombiano (10 dígitos que empiezan
 * por 3) se le antepone el 57. Si ya viene con él (573001234567) no se duplica, y
 * un número con indicativo de otro país (11 dígitos o más) va tal cual. Un fijo
 * o cualquier otra cosa no tiene WhatsApp fiable: `null`.
 */
export function buildColombiaWhatsappUrl(phone: string | null | undefined, message: string): string | null {
  const digits = (phone ?? "").replace(/\D/g, "")
  let international: string | null = null
  if (/^3\d{9}$/.test(digits)) international = `57${digits}`
  else if (/^573\d{9}$/.test(digits)) international = digits
  else if (digits.length >= 11 && digits.length <= 15 && !digits.startsWith("57")) international = digits
  if (!international) return null
  return `https://wa.me/${international}?text=${encodeURIComponent(message)}`
}
