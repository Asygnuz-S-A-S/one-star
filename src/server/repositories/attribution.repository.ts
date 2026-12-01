import "server-only"
import { prisma } from "../db/prisma"

export interface VisitorAttribution {
  id: string
  utmId: string | null
  /** `fbc` armado en el servidor; respaldo cuando no llegó la cookie `_fbc`. */
  metaFbc: string | null
  utmSource: string | null
  utmMedium: string | null
  utmCampaign: string | null
  utmContent: string | null
  utmTerm: string | null
}

/**
 * Primer toque del visitante que está comprando, para congelarlo en el pedido.
 * Archivo aparte de `web-analytics.repository` a propósito: aquí solo se lee,
 * y así la analítica y el checkout no se pisan.
 */
export async function findVisitorAttribution(anonId: string): Promise<VisitorAttribution | null> {
  return prisma.webVisitor.findUnique({
    where: { anonId },
    select: {
      id: true,
      utmId: true,
      metaFbc: true,
      utmSource: true,
      utmMedium: true,
      utmCampaign: true,
      utmContent: true,
      utmTerm: true,
    },
  })
}
