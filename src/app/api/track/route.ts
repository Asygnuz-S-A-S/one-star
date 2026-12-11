import { cookies } from "next/headers"
import { consumePublicRateLimit } from "@/server/services/public-rate-limit.service"
import {
  SESSION_COOKIE,
  VISITOR_COOKIE,
  trackFunnelEvent,
  trackWebHit,
} from "@/server/services/web-analytics.service"
import {
  isExplicitEventPayload,
  trackEventSchema,
  trackHitSchema,
  type TrackEventPayload,
  type TrackHitPayload,
} from "@/server/validators/web-analytics.validator"
import { COOKIE_CONSENT_KEY } from "@/lib/cookies/consent"

/**
 * Analítica propia (first-party). El navegador manda aquí cada vista con
 * `navigator.sendBeacon`. Al ser nuestro propio dominio, los bloqueadores de
 * anuncios no lo tumban como hacen con el píxel de Meta.
 *
 * Dos formas de cuerpo:
 * - Vista: `{ path, query, referrer }`. El tipo lo decide el servidor por la ruta.
 * - Evento explícito del embudo: `{ event, path, data }` (agregar a la bolsa,
 *   abrir la pasarela, error de pago…), con un esquema cerrado por evento.
 *
 * Responde 204 siempre que el cuerpo sea válido: medir nunca debe romper la
 * navegación de un cliente.
 */
export const dynamic = "force-dynamic"
export const runtime = "nodejs"

/**
 * Límite por IP: 120 vistas por minuto. Va por el servicio compartido
 * (respaldado en base) y no por la cookie del visitante, que la manda el
 * cliente y se puede rotar para esquivarlo.
 */
const RATE_LIMIT_MAX = 120
const RATE_LIMIT_WINDOW_MS = 60_000

type ParsedBody =
  | { kind: "event"; data: TrackEventPayload }
  | { kind: "hit"; data: TrackHitPayload }

/** Valida el cuerpo según su forma. `null` = inválido. */
function parseBody(payload: unknown): ParsedBody | null {
  if (isExplicitEventPayload(payload)) {
    const parsed = trackEventSchema.safeParse(payload)
    return parsed.success ? { kind: "event", data: parsed.data } : null
  }
  const parsed = trackHitSchema.safeParse(payload)
  return parsed.success ? { kind: "hit", data: parsed.data } : null
}

export async function POST(request: Request) {
  let payload: unknown
  try {
    payload = await request.json()
  } catch {
    return new Response(null, { status: 400 })
  }

  const body = parseBody(payload)
  if (!body) {
    return new Response(null, { status: 400 })
  }

  const rateLimit = await consumePublicRateLimit("web-analytics", request.headers, {
    max: RATE_LIMIT_MAX,
    windowMs: RATE_LIMIT_WINDOW_MS,
  }).catch(() => ({ allowed: true as const }))
  if (!rateLimit.allowed) {
    return new Response(null, { status: 429 })
  }

  const cookieStore = await cookies()
  const visitorCookie = cookieStore.get(VISITOR_COOKIE)?.value ?? null
  const sessionCookie = cookieStore.get(SESSION_COOKIE)?.value ?? null
  const userAgent = request.headers.get("user-agent")

  try {
    const result =
      body.kind === "event"
        ? // Evento explícito: no toca UTM ni el clic del anuncio, así que no depende del consentimiento.
          await trackFunnelEvent({
            event: body.data.event,
            path: body.data.path,
            data: body.data.data,
            userAgent,
            visitorCookie,
            sessionCookie,
          })
        : await trackWebHit({
            path: body.data.path,
            query: body.data.query,
            referrer: body.data.referrer ?? null,
            userAgent,
            visitorCookie,
            sessionCookie,
            // El clic del anuncio solo se guarda con consentimiento (lo decide el servicio).
            cookieConsent: cookieStore.get(COOKIE_CONSENT_KEY)?.value ?? null,
            consentReplay: body.data.replay === "consent",
            clickedAt: body.data.clickedAt ?? null,
          })

    const secure = process.env.NODE_ENV === "production"
    for (const cookie of result.cookiesToSet) {
      cookieStore.set(cookie.name, cookie.value, {
        httpOnly: true,
        sameSite: "lax",
        secure,
        path: "/",
        ...(cookie.maxAge === undefined ? {} : { maxAge: cookie.maxAge }),
      })
    }
  } catch (error) {
    // Nunca propagamos: un fallo midiendo no puede afectar al cliente.
    console.error("[api/track] no se pudo registrar el evento:", error)
    return new Response(null, { status: 204 })
  }

  return new Response(null, { status: 204 })
}
