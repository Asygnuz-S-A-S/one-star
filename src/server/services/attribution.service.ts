import "server-only"

import { findVisitorAttribution } from "@/server/repositories/attribution.repository"

/**
 * Congela en el pedido de dónde venía la persona al comprar.
 *
 * Por qué en el pedido y no solo en el visitante: el primer toque del visitante
 * se puede perder (cookie borrada, otro dispositivo) y el webhook de pago corre
 * sin navegador, así que no puede leer ninguna cookie. Guardarlo en el pedido
 * deja el dato inmutable y disponible cuando la pasarela confirme el pago, que
 * es el único momento en que se le puede avisar a Meta de una venta real.
 *
 * Sobre el consentimiento: los UTM son datos propios y la analítica de la
 * tienda ya los registra sin consentimiento. En cambio `_fbc` y `_fbp` son
 * cookies que solo existen si la persona aceptó y el píxel cargó, así que el
 * consentimiento se respeta por construcción. El user-agent solo se guarda
 * cuando hay alguno de esos dos identificadores: sin ellos no hay nada que
 * atribuir y no tiene sentido mandarle a Meta el navegador de alguien.
 */
export interface PurchaseAttributionInput {
  /** Cookie `os_vid`: el visitante de la analítica propia. */
  visitorAnonId?: string | null
  /**
   * Cookie `_fbc`, que el píxel crea a partir del `fbclid` del anuncio. Si no
   * llegó (bloqueador de anuncios), se cae al que el servidor armó en el
   * visitante. La cookie manda porque el píxel la refresca con cada clic nuevo.
   */
  fbc?: string | null
  /** Cookie `_fbp` del píxel. */
  fbp?: string | null
  /** Cabecera `user-agent` de quien está comprando. */
  userAgent?: string | null
}

export interface PurchaseAttribution {
  attributionUtmId: string | null
  attributionUtmSource: string | null
  attributionUtmMedium: string | null
  attributionUtmCampaign: string | null
  attributionUtmContent: string | null
  attributionUtmTerm: string | null
  webVisitorId: string | null
  metaFbc: string | null
  metaFbp: string | null
  metaUserAgent: string | null
}

/** Tope defensivo: estos valores van a la base y vienen del navegador. */
const MAX_LENGTH = 400
const MAX_USER_AGENT_LENGTH = 500

function clean(value: string | null | undefined, max = MAX_LENGTH): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  return trimmed.slice(0, max)
}

const EMPTY: PurchaseAttribution = {
  attributionUtmId: null,
  attributionUtmSource: null,
  attributionUtmMedium: null,
  attributionUtmCampaign: null,
  attributionUtmContent: null,
  attributionUtmTerm: null,
  webVisitorId: null,
  metaFbc: null,
  metaFbp: null,
  metaUserAgent: null,
}

export async function buildPurchaseAttribution(
  input: PurchaseAttributionInput,
): Promise<PurchaseAttribution> {
  const fbc = clean(input.fbc)
  const fbp = clean(input.fbp)
  const anonId = clean(input.visitorAnonId, 64)

  // Medir no puede tumbar una compra: ante cualquier falla el pedido sigue.
  const visitor = anonId
    ? await findVisitorAttribution(anonId).catch((error: unknown) => {
        console.error(`[atribucion] No se pudo leer el visitante ${anonId}:`, error)
        return null
      })
    : null

  return {
    ...EMPTY,
    attributionUtmId: clean(visitor?.utmId),
    attributionUtmSource: clean(visitor?.utmSource),
    attributionUtmMedium: clean(visitor?.utmMedium),
    attributionUtmCampaign: clean(visitor?.utmCampaign),
    attributionUtmContent: clean(visitor?.utmContent),
    attributionUtmTerm: clean(visitor?.utmTerm),
    webVisitorId: anonId,
    metaFbc: fbc ?? clean(visitor?.metaFbc),
    metaFbp: fbp,
    metaUserAgent:
      fbc || fbp || visitor?.metaFbc ? clean(input.userAgent, MAX_USER_AGENT_LENGTH) : null,
  }
}
