const COLOMBIA_DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Bogota",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
})

export function toColombiaDateInput(value: string | null | undefined): string {
  if (!value) return ""

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""

  const parts = Object.fromEntries(
    COLOMBIA_DATE_FORMATTER
      .formatToParts(date)
      .filter((part) => part.type === "year" || part.type === "month" || part.type === "day")
      .map((part) => [part.type, part.value]),
  )

  return `${parts.year}-${parts.month}-${parts.day}`
}

/**
 * Fecha "dd/MM/yyyy" en hora de Colombia. Sirve para mostrar fechas guardadas
 * como límite de día en Colombia (p. ej. el final inclusivo de un cupón, que
 * queda a las 04:59:59.999Z del día siguiente) sin que el navegador o el
 * servidor las corran un día según su propia zona horaria.
 */
export function formatColombiaDate(value: Date | string | null | undefined): string {
  if (!value) return ""

  const iso = toColombiaDateInput(value instanceof Date ? value.toISOString() : value)
  if (!iso) return ""

  const [year, month, day] = iso.split("-")
  return `${day}/${month}/${year}`
}
