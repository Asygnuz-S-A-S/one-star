import "server-only"

export interface AddiRawPolicy {
  discount: number
  productType: string
  policyMaxAmount: number
  isVisible: boolean
}

export interface AddiRawConfigResponse {
  minAmount: number
  maxAmount: number
  policy?: AddiRawPolicy
  policies?: AddiRawPolicy[]
  widgetConfig?: {
    widgetVersion?: string
    widgetShowPreapproval?: boolean
  }
  checkoutConfig?: {
    version?: string
  }
  isActiveAlly: boolean
  isActivePayNow?: boolean
}

export interface AddiWidgetEvaluation {
  available: boolean
  allySlug: string
  requestedAmount: number
  minAmount: number
  maxAmount: number
  inRange: boolean
  outOfRangeNotice?: string
  widgetVersion?: string
  widgetShowPreapproval?: boolean
  /**
   * "addi": rango leído de la API pública de Addi.
   * "fallback": el servidor no pudo leerla (p. ej. su firewall bloqueó la IP)
   * y se usa el rango fijo de ADDI_MIN_AMOUNT / ADDI_MAX_AMOUNT. El widget
   * oficial igual consulta a Addi desde el navegador del cliente.
   */
  source?: "addi" | "fallback"
}

export function getAddiAllySlug(): string {
  return process.env.ADDI_ALLY_SLUG?.trim() || "onestar-ecommerce"
}

/**
 * La configuración de Addi (mínimo, máximo, si el aliado está activo) no
 * depende del precio del producto, así que se consulta UNA vez por aliado con
 * un monto de referencia y el rango se evalúa aquí. Antes se consultaba por
 * cada precio y las fallas no se guardaban: con tráfico alto (p. ej. los
 * robots de Meta revisando anuncios) cada visita llamaba a Addi y su firewall
 * bloqueó la IP del servidor.
 *
 * - Éxito: se guarda 30 min.
 * - Falla (red, timeout, 5xx): se guarda "sin dato" 5 min, sin reintentar.
 * - Bloqueo (403/429): se guarda "sin dato" 15 min para no alargar el bloqueo.
 * - Consultas simultáneas comparten la misma petición.
 */
const REFERENCE_AMOUNT = 100000
const DEFAULT_FALLBACK_MIN_AMOUNT = 50000
const DEFAULT_FALLBACK_MAX_AMOUNT = 3000000
const SUCCESS_TTL_MS = 30 * 60 * 1000
const FAILURE_TTL_MS = 5 * 60 * 1000
const BLOCKED_TTL_MS = 15 * 60 * 1000
const REQUEST_TIMEOUT_MS = 3500

const configCache = new Map<string, { data: AddiRawConfigResponse | null; expiresAt: number }>()
const inFlight = new Map<string, Promise<AddiRawConfigResponse | null>>()

export function clearAddiConfigCacheForTesting(): void {
  configCache.clear()
  inFlight.clear()
}

async function requestAddiConfig(
  allySlug: string
): Promise<{ data: AddiRawConfigResponse | null; ttlMs: number }> {
  const endpoint = `https://channels-public-api.addi.com/allies/${encodeURIComponent(
    allySlug
  )}/config?requestedamount=${REFERENCE_AMOUNT}`

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(endpoint, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
      cache: "no-store",
    })

    if (!response.ok) {
      const blocked = response.status === 403 || response.status === 429
      console.warn(
        `[addi-config] Error HTTP ${response.status} de la API de Addi; sin reintentar por ${
          blocked ? 15 : 5
        } min`
      )
      return { data: null, ttlMs: blocked ? BLOCKED_TTL_MS : FAILURE_TTL_MS }
    }

    const data = (await response.json()) as AddiRawConfigResponse
    return { data, ttlMs: SUCCESS_TTL_MS }
  } catch (error) {
    console.warn("[addi-config] Fallo al consultar configuración de Addi; sin reintentar por 5 min:", error)
    return { data: null, ttlMs: FAILURE_TTL_MS }
  } finally {
    clearTimeout(timeoutId)
  }
}

export async function fetchAddiConfig(
  allySlug: string = getAddiAllySlug()
): Promise<AddiRawConfigResponse | null> {
  const cached = configCache.get(allySlug)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data
  }

  const pending = inFlight.get(allySlug)
  if (pending) return pending

  const request = requestAddiConfig(allySlug)
    .then(({ data, ttlMs }) => {
      configCache.set(allySlug, { data, expiresAt: Date.now() + ttlMs })
      return data
    })
    .finally(() => {
      inFlight.delete(allySlug)
    })
  inFlight.set(allySlug, request)
  return request
}

function readPositiveAmount(value: string | undefined, fallback: number): number {
  const parsed = Number(value?.trim())
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : fallback
}

/**
 * Rango que se usa cuando el servidor no logra leer la configuración de Addi.
 * Por defecto 50.000 a 3.000.000 COP, el rango publicado por Addi para el
 * aliado. Si las variables vienen mal (mínimo mayor que máximo), se ignoran.
 */
export function getAddiFallbackRange(): { minAmount: number; maxAmount: number } {
  const minAmount = readPositiveAmount(process.env.ADDI_MIN_AMOUNT, DEFAULT_FALLBACK_MIN_AMOUNT)
  const maxAmount = readPositiveAmount(process.env.ADDI_MAX_AMOUNT, DEFAULT_FALLBACK_MAX_AMOUNT)
  if (minAmount > maxAmount) {
    return { minAmount: DEFAULT_FALLBACK_MIN_AMOUNT, maxAmount: DEFAULT_FALLBACK_MAX_AMOUNT }
  }
  return { minAmount, maxAmount }
}

const copFormatter = new Intl.NumberFormat("es-CO", {
  style: "currency",
  currency: "COP",
  maximumFractionDigits: 0,
})

function evaluateRange(
  allySlug: string,
  requestedAmount: number,
  minAmount: number,
  maxAmount: number
): Pick<AddiWidgetEvaluation, "allySlug" | "requestedAmount" | "minAmount" | "maxAmount" | "inRange" | "outOfRangeNotice"> {
  const inRange = requestedAmount >= minAmount && requestedAmount <= maxAmount
  return {
    allySlug,
    requestedAmount,
    minAmount,
    maxAmount,
    inRange,
    outOfRangeNotice: inRange
      ? undefined
      : `Addi aplica para compras entre ${copFormatter.format(minAmount)} y ${copFormatter.format(maxAmount)}`,
  }
}

export async function getAddiWidgetEvaluation(
  requestedAmount: number,
  overrideAllySlug?: string
): Promise<AddiWidgetEvaluation | null> {
  const allySlug = overrideAllySlug || getAddiAllySlug()
  const config = await fetchAddiConfig(allySlug)

  if (!config) {
    // Sin la configuración (Addi bloqueó la IP del servidor o no respondió) no
    // se esconde Addi: se usa el rango fijo y el widget oficial consulta a
    // Addi desde el navegador del cliente.
    const { minAmount, maxAmount } = getAddiFallbackRange()
    return {
      available: true,
      ...evaluateRange(allySlug, requestedAmount, minAmount, maxAmount),
      source: "fallback",
    }
  }

  // Si isActiveAlly es false o policy.isVisible es false, no muestres el widget
  const isVisible = config.policy?.isVisible ?? true
  if (!config.isActiveAlly || !isVisible) {
    return {
      available: false,
      allySlug,
      requestedAmount,
      minAmount: config.minAmount,
      maxAmount: config.maxAmount,
      inRange: false,
      source: "addi",
    }
  }

  return {
    available: true,
    ...evaluateRange(allySlug, requestedAmount, config.minAmount, config.maxAmount),
    widgetVersion: config.widgetConfig?.widgetVersion,
    widgetShowPreapproval: config.widgetConfig?.widgetShowPreapproval,
    source: "addi",
  }
}
