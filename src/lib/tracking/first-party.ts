/**
 * Eventos explícitos de la analítica propia, del lado del navegador.
 *
 * Van a `/api/track` (nuestro dominio) con `sendBeacon`, que sobrevive a una
 * navegación inmediata (p. ej. la redirección a Addi) y no frena la página.
 * Como las vistas, no dependen del consentimiento de cookies: no llevan datos
 * personales, ni IP, ni identificadores de anuncios.
 *
 * Nunca lanza: medir no puede romper la compra.
 */

import type { FunnelEventDataMap, FunnelEventName } from "@/lib/analytics/funnel-events"

export const TRACK_ENDPOINT = "/api/track"

function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/")
}

/** Envía un cuerpo JSON a `/api/track` sin bloquear. `false` si no salió. */
export function postTrackPayload(body: string): boolean {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      const blob = new Blob([body], { type: "application/json" })
      if (navigator.sendBeacon(TRACK_ENDPOINT, blob)) return true
    }
    if (typeof fetch !== "function") return false
    // Reserva para navegadores sin sendBeacon o cuando la cola está llena.
    void fetch(TRACK_ENDPOINT, {
      method: "POST",
      body,
      headers: { "Content-Type": "application/json" },
      keepalive: true,
    }).catch(() => {})
    return true
  } catch {
    return false
  }
}

export function trackFirstPartyEvent<E extends FunnelEventName>(
  event: E,
  data: FunnelEventDataMap[E],
): boolean {
  if (typeof window === "undefined") return false
  const path = window.location?.pathname || "/"
  if (isAdminPath(path)) return false
  try {
    return postTrackPayload(JSON.stringify({ event, path, data }))
  } catch {
    return false
  }
}
