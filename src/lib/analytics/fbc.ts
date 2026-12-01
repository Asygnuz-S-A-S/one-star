/**
 * `fbc` armado del lado del servidor desde el `fbclid` del anuncio, con el
 * formato de Meta `fb.1.<ms del clic>.<fbclid>`. Es el respaldo de la cookie
 * `_fbc` cuando un bloqueador tumba el píxel.
 */

/** El `fbclid` es base64url; cualquier otra cosa no es de Meta y no se guarda. */
const FBCLID_PATTERN = /^[A-Za-z0-9_-]{8,500}$/
/** Meta solo empareja dentro de los 7 días siguientes al clic. */
export const FBC_MAX_CLICK_AGE_MS = 7 * 24 * 60 * 60 * 1000

/** Lee y valida el `fbclid` del query. `null` si no viene o no tiene forma de `fbclid`. */
export function readFbclid(query: string): string | null {
  const params = new URLSearchParams(query.startsWith("?") ? query.slice(1) : query)
  const value = params.get("fbclid")?.trim()
  return value && FBCLID_PATTERN.test(value) ? value : null
}

/**
 * Instante del clic: el que reporta el navegador si es creíble (no futuro y
 * dentro de la ventana de 7 días), o `now`. El navegador lo manda cuando la
 * persona acepta cookies minutos después de aterrizar: usar la hora de la
 * aceptación correría la ventana de emparejamiento en contra.
 */
export function resolveClickTime(clickedAt: number | null | undefined, now: number): number {
  if (typeof clickedAt !== "number" || !Number.isFinite(clickedAt)) return now
  if (clickedAt > now || now - clickedAt > FBC_MAX_CLICK_AGE_MS) return now
  return Math.floor(clickedAt)
}

export function buildFbc(fbclid: string, clickedAtMs: number): string {
  return `fb.1.${clickedAtMs}.${fbclid}`
}

/** El `fbclid` dentro de un `fbc` guardado (todo lo que va después del tercer punto). */
export function fbclidFromFbc(fbc: string | null | undefined): string | null {
  if (!fbc) return null
  const parts = fbc.split(".")
  return parts.length >= 4 ? parts.slice(3).join(".") : null
}
