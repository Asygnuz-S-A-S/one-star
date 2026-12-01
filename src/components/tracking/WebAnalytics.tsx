"use client"

import { Suspense, useEffect, useRef } from "react"
import { usePathname, useSearchParams } from "next/navigation"
import { COOKIE_CONSENT_EVENT } from "@/lib/cookies/consent"

/**
 * Analítica propia: manda cada vista a `/api/track`, en nuestro dominio.
 *
 * Usa `sendBeacon`, que el navegador entrega en segundo plano y sobrevive a que
 * la persona cambie de página: no frena la navegación ni pelea con el render.
 * El tipo de evento lo decide el servidor (ver `lib/analytics/web-events.ts`).
 */

const TRACK_ENDPOINT = "/api/track"

export function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/")
}

/** Reenvío al decidir sobre cookies: no cuenta como vista (ver `/api/track`). */
export interface ConsentReplay {
  replay: "consent"
  /** Cuándo llegó el `fbclid` (ms): el `fbc` debe llevar la hora del clic, no la de aceptar. */
  clickedAt?: number
}

/** Aterrizaje desde un anuncio, guardado SOLO en memoria hasta que la persona decida. */
export interface PendingAdClick {
  path: string
  query: string
  clickedAt: number
}

export function hasFbclid(query: string): boolean {
  return new URLSearchParams(query).has("fbclid")
}

export function sendHit(
  path: string,
  query: string,
  referrer: string,
  replay?: ConsentReplay,
): void {
  const body = JSON.stringify({ path, query, referrer: referrer || null, ...replay })

  try {
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      const blob = new Blob([body], { type: "application/json" })
      if (navigator.sendBeacon(TRACK_ENDPOINT, blob)) return
    }
    // Reserva para navegadores sin sendBeacon o cuando la cola está llena.
    void fetch(TRACK_ENDPOINT, {
      method: "POST",
      body,
      headers: { "Content-Type": "application/json" },
      keepalive: true,
    }).catch(() => {})
  } catch {
    // Medir no puede romper la página.
  }
}

/**
 * Qué mandar cuando cambia el consentimiento. Al aceptar se reenvía la URL de
 * aterrizaje con su `fbclid` (en la primera visita el hit salió ANTES del banner,
 * así que el servidor no lo guardó). Al rechazar se avisa para que borre el clic
 * guardado. Repetir aceptar/rechazar es idempotente del lado del servidor.
 */
export function consentReplayFor(
  consent: unknown,
  pending: PendingAdClick | null,
  currentPath: string,
): { path: string; query: string; replay: ConsentReplay } | null {
  if (consent === "accepted") {
    if (!pending) return null
    return {
      path: pending.path,
      query: pending.query,
      replay: { replay: "consent", clickedAt: pending.clickedAt },
    }
  }
  if (consent === "rejected") {
    return { path: currentPath, query: "", replay: { replay: "consent" } }
  }
  return null
}

function WebAnalyticsTracker() {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const lastHit = useRef<string | null>(null)
  const pendingAdClick = useRef<PendingAdClick | null>(null)

  useEffect(() => {
    if (!pathname || isAdminPath(pathname)) return

    const query = searchParams.toString()
    const key = `${pathname}?${query}`
    // El efecto puede repetirse (StrictMode, re-render): un hit por URL.
    if (lastHit.current === key) return
    lastHit.current = key

    if (hasFbclid(query)) {
      pendingAdClick.current = { path: pathname, query, clickedAt: Date.now() }
    }
    sendHit(pathname, query, typeof document === "undefined" ? "" : document.referrer)
  }, [pathname, searchParams])

  useEffect(() => {
    function handleConsent(event: Event) {
      const currentPath = window.location.pathname
      if (isAdminPath(currentPath)) return
      const consent = (event as CustomEvent<{ consent?: unknown }>).detail?.consent
      const replay = consentReplayFor(consent, pendingAdClick.current, currentPath)
      if (replay) sendHit(replay.path, replay.query, "", replay.replay)
    }
    window.addEventListener(COOKIE_CONSENT_EVENT, handleConsent)
    return () => window.removeEventListener(COOKIE_CONSENT_EVENT, handleConsent)
  }, [])

  return null
}

export default function WebAnalytics() {
  // `useSearchParams` obliga a un límite de Suspense para no volver dinámica
  // toda la página que monte este componente.
  return (
    <Suspense fallback={null}>
      <WebAnalyticsTracker />
    </Suspense>
  )
}
