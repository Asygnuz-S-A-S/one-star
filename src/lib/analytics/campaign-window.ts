import { toColombiaDateInput } from "@/lib/colombia-date"

/** Colombia no tiene horario de verano: siempre UTC-5. */
const COLOMBIA_UTC_OFFSET = "-05:00"
const DAY_MS = 24 * 60 * 60 * 1000

export interface CampaignWindow {
  /** Primer día incluido, `YYYY-MM-DD` en el calendario de Colombia. */
  since: string
  /** Último día incluido: hoy en Colombia. */
  until: string
  /** Medianoche de Colombia del primer día. Es el corte de los pedidos pagados. */
  sinceInstant: Date
}

/**
 * Ventana de N días calendario que termina hoy (hora de Colombia).
 *
 * La inversión de Meta llega por día, así que los ingresos se cortan en el
 * mismo borde: si se usaran "las últimas 24 h" como el resto del panel, el ROAS
 * de "Hoy" compararía un día de ventas contra dos días de gasto.
 */
export function campaignWindow(days: number, now: Date = new Date()): CampaignWindow {
  const span = Number.isFinite(days) ? Math.max(1, Math.floor(days)) : 1
  const until = toColombiaDateInput(now.toISOString())
  const untilMidnight = new Date(`${until}T00:00:00${COLOMBIA_UTC_OFFSET}`)
  const sinceInstant = new Date(untilMidnight.getTime() - (span - 1) * DAY_MS)
  return { since: toColombiaDateInput(sinceInstant.toISOString()), until, sinceInstant }
}

/** `YYYY-MM-DD` → medianoche UTC, que es como Prisma lee y escribe las columnas `@db.Date`. */
export function dateOnlyToUtc(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`)
}
