/**
 * Este módulo lo importan Server Components y rutas de API (p. ej. `/api/track`,
 * que lee la cookie de consentimiento del lado del servidor), así que NO puede
 * importar hooks de React: hacerlo rompe el build con "You're importing a module
 * that depends on useSyncExternalStore into a React Server Component module".
 * Lo que necesite estado reactivo va en un módulo aparte marcado "use client".
 */
export const COOKIE_CONSENT_KEY = "onestar_cookie_consent"
export const COOKIE_CONSENT_EVENT = "onestar_cookie_consent_changed"
export const COOKIE_BANNER_OPEN_EVENT = "onestar_open_cookie_banner"

export type CookieConsentStatus = "accepted" | "rejected"

export function getCookieConsent(): CookieConsentStatus | null {
  if (typeof document === "undefined") return null
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE_CONSENT_KEY}=([^;]+)`))
  if (!match) return null
  const value = match[1]
  return value === "accepted" ? "accepted" : value === "rejected" ? "rejected" : null
}

export function setCookieConsent(status: CookieConsentStatus): void {
  if (typeof document === "undefined") return
  const oneYearInSeconds = 365 * 24 * 60 * 60
  document.cookie = `${COOKIE_CONSENT_KEY}=${status}; path=/; max-age=${oneYearInSeconds}; SameSite=Lax`
  window.dispatchEvent(
    new CustomEvent(COOKIE_CONSENT_EVENT, {
      detail: { consent: status },
    })
  )
}

export function openCookieBanner(): void {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent(COOKIE_BANNER_OPEN_EVENT))
}
