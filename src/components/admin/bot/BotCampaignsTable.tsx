import type { BotCampaignPerformance } from "@/server/services/lead-metrics.service"

interface BotCampaignsTableProps {
  campaigns: BotCampaignPerformance[]
}

const numero = new Intl.NumberFormat("es-CO")
const moneda = new Intl.NumberFormat("es-CO", {
  style: "currency",
  currency: "COP",
  maximumFractionDigits: 0,
})

export default function BotCampaignsTable({ campaigns }: BotCampaignsTableProps) {
  return (
    <section className="rounded-store-sm border border-black/10 bg-white p-4 dark:border-white/10 dark:bg-white/5">
      <h2 className="font-barlow text-sm font-bold uppercase tracking-widest text-[#1C1C1C] dark:text-white">
        Rendimiento por campaña
      </h2>
      <p className="mt-1 font-montserrat text-xs text-[#4A4A4A] dark:text-white/60">
        Agrupado por <code className="rounded bg-black/5 px-1 py-0.5 text-[11px] dark:bg-white/10">Lead.utmCampaign</code>. Las
        conversaciones sin campaña se mantienen agrupadas en la fila «Sin campaña».
      </p>

      <div className="mt-3">
        {campaigns.length === 0 ? (
          <p className="py-6 text-center font-montserrat text-sm text-[#4A4A4A] dark:text-white/50">
            Sin conversaciones ni pedidos del bot en esta ventana.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left">
              <thead>
                <tr className="border-b border-black/10 font-montserrat text-[11px] uppercase tracking-wider text-[#4A4A4A] dark:border-white/10 dark:text-white/60">
                  <th className="py-2 pr-4 font-semibold">Campaña</th>
                  <th className="px-3 py-2 text-right font-semibold">Conversaciones</th>
                  <th className="px-3 py-2 text-right font-semibold">Pidieron humano</th>
                  <th className="px-3 py-2 text-right font-semibold">Pedidos pagados</th>
                  <th className="px-3 py-2 text-right font-semibold">Ingresos</th>
                  <th className="py-2 pl-3 text-right font-semibold">Conversión</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5 font-montserrat text-sm dark:divide-white/10">
                {campaigns.map((fila) => (
                  <tr key={fila.hasCampaign ? `utm:${fila.campaign}` : "__sin_campana__"}>
                    <td className="py-2.5 pr-4">
                      <span
                        className={
                          fila.hasCampaign
                            ? "font-semibold text-[#1C1C1C] dark:text-white"
                            : "italic text-[#4A4A4A] dark:text-white/60"
                        }
                      >
                        {fila.campaign}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-barlow font-bold text-[#1C1C1C] dark:text-white">
                      {numero.format(fila.conversations)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-[#4A4A4A] dark:text-white/80">
                      {numero.format(fila.requestedHuman)}
                      <span className="ml-1 text-xs text-[#4A4A4A]/70 dark:text-white/50">
                        ({fila.humanRequestRate}%)
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-barlow font-bold text-[#1C1C1C] dark:text-white">
                      {numero.format(fila.paidOrders)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-barlow font-bold text-[#1C1C1C] dark:text-white">
                      {moneda.format(fila.revenue)}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <span
                        className={`inline-block rounded-full px-2 py-0.5 font-barlow text-xs font-bold ${
                          fila.convertingConversations > 0
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-black/5 text-[#4A4A4A] dark:bg-white/10 dark:text-white/60"
                        }`}
                      >
                        {fila.conversionRate}%
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  )
}
