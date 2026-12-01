import "server-only"
import { prisma } from "../db/prisma"

/**
 * Inversión publicitaria diaria por campaña (`AdSpendDaily`).
 *
 * La llave única [adAccountId, campaignId, date] es lo que hace idempotente la
 * sincronización: volver a bajar un día lo SOBRESCRIBE en vez de sumarlo. Meta
 * reajusta las cifras hasta ~72 h, así que re-sincronizar días viejos es normal.
 */

export interface AdSpendDayInput {
  adAccountId: string
  campaignId: string
  campaignName: string | null
  /** Día del gasto a medianoche UTC (columna `@db.Date`). */
  date: Date
  spend: number
  impressions: number
  clicks: number
  currency: string
}

export interface CampaignSpendRow {
  campaignId: string
  campaignName: string | null
  spend: number
  impressions: number
  clicks: number
  currency: string
}

/** Upserts por transacción: suficiente para no abrir cientos de transacciones. */
const UPSERT_BATCH_SIZE = 100

export async function upsertAdSpendDays(rows: AdSpendDayInput[], syncedAt: Date): Promise<number> {
  for (let start = 0; start < rows.length; start += UPSERT_BATCH_SIZE) {
    const batch = rows.slice(start, start + UPSERT_BATCH_SIZE)
    await prisma.$transaction(
      batch.map((row) =>
        prisma.adSpendDaily.upsert({
          where: {
            adAccountId_campaignId_date: {
              adAccountId: row.adAccountId,
              campaignId: row.campaignId,
              date: row.date,
            },
          },
          create: { ...row, syncedAt },
          update: {
            campaignName: row.campaignName,
            spend: row.spend,
            impressions: row.impressions,
            clicks: row.clicks,
            currency: row.currency,
            syncedAt,
          },
        }),
      ),
    )
  }
  return rows.length
}

/**
 * Borra los días del rango que Meta ya no reporta (por ejemplo, un gasto que
 * reajustó a cero). Todo lo que la sincronización acaba de escribir lleva
 * `syncedAt` = `syncStartedAt`, así que lo anterior a eso dentro del rango quedó
 * viejo. Solo se llama si la descarga llegó completa.
 */
export async function deleteStaleAdSpend(input: {
  adAccountId: string
  from: Date
  to: Date
  syncStartedAt: Date
}): Promise<number> {
  const result = await prisma.adSpendDaily.deleteMany({
    where: {
      adAccountId: input.adAccountId,
      date: { gte: input.from, lte: input.to },
      syncedAt: { lt: input.syncStartedAt },
    },
  })
  return result.count
}

/** Inversión sumada por campaña desde `from` (incluido) para una cuenta. */
export async function sumAdSpendByCampaign(
  adAccountId: string,
  from: Date,
): Promise<CampaignSpendRow[]> {
  const where = { adAccountId, date: { gte: from } }
  const [totals, latestNames] = await Promise.all([
    prisma.adSpendDaily.groupBy({
      by: ["campaignId", "currency"],
      where,
      _sum: { spend: true, impressions: true, clicks: true },
    }),
    // El nombre más reciente de cada campaña: se reescribe en el administrador de anuncios.
    prisma.adSpendDaily.findMany({
      where: { ...where, campaignName: { not: null } },
      distinct: ["campaignId"],
      orderBy: [{ campaignId: "asc" }, { date: "desc" }],
      select: { campaignId: true, campaignName: true },
    }),
  ])

  const nameById = new Map(latestNames.map((row) => [row.campaignId, row.campaignName]))
  return totals.map((row) => ({
    campaignId: row.campaignId,
    campaignName: nameById.get(row.campaignId) ?? null,
    spend: Number(row._sum.spend ?? 0),
    impressions: row._sum.impressions ?? 0,
    clicks: row._sum.clicks ?? 0,
    currency: row.currency,
  }))
}

/** Última vez que se guardó inversión de esta cuenta. */
export async function findLatestAdSpendSync(adAccountId: string): Promise<Date | null> {
  const result = await prisma.adSpendDaily.aggregate({
    where: { adAccountId },
    _max: { syncedAt: true },
  })
  return result._max.syncedAt ?? null
}
