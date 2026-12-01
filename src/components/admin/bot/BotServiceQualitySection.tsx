import type {
  BotHandoffReason,
  BotHandoffResolutionStats,
} from "@/server/services/lead-metrics.service"

interface BotServiceQualitySectionProps {
  handoffReasons: BotHandoffReason[]
  resolution: BotHandoffResolutionStats
  days: number
}

const numero = new Intl.NumberFormat("es-CO")

export default function BotServiceQualitySection({
  handoffReasons,
  resolution,
  days,
}: BotServiceQualitySectionProps) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="rounded-store-sm border border-black/10 bg-white p-4 dark:border-white/10 dark:bg-white/5">
        <h2 className="font-barlow text-sm font-bold uppercase tracking-widest text-[#1C1C1C] dark:text-white">
          Motivos de escalamiento
        </h2>
        <p className="mt-1 font-montserrat text-xs text-[#4A4A4A] dark:text-white/60">
          Por qué las conversaciones pidieron pasar con una asesora en los últimos {days} días.
        </p>

        <div className="mt-3">
          {handoffReasons.length === 0 ? (
            <p className="py-6 text-center font-montserrat text-sm text-[#4A4A4A] dark:text-white/50">
              No hay escalamientos a humano registrados en esta ventana.
            </p>
          ) : (
            <ul className="divide-y divide-black/5 dark:divide-white/10">
              {handoffReasons.map((item) => (
                <li
                  key={item.hasReason ? `reason:${item.reason}` : "__sin_motivo__"}
                  className="flex items-center justify-between gap-3 py-2.5"
                >
                  <span
                    className={`min-w-0 truncate font-montserrat text-sm ${
                      item.hasReason
                        ? "text-[#1C1C1C] dark:text-white/90"
                        : "italic text-[#4A4A4A] dark:text-white/60"
                    }`}
                  >
                    {item.reason}
                  </span>
                  <span className="shrink-0 font-barlow text-sm font-bold text-[#1C1C1C] dark:text-white">
                    {numero.format(item.count)}{" "}
                    <span className="font-montserrat text-xs font-normal text-[#4A4A4A] dark:text-white/60">
                      ({item.share}%)
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="rounded-store-sm border border-black/10 bg-white p-4 dark:border-white/10 dark:bg-white/5">
        <h2 className="font-barlow text-sm font-bold uppercase tracking-widest text-[#1C1C1C] dark:text-white">
          Tiempo promedio de respuesta humana
        </h2>
        <p className="mt-1 font-montserrat text-xs text-[#4A4A4A] dark:text-white/60">
          Tiempo transcurrido entre la solicitud de asesora y el evento{" "}
          <code className="rounded bg-black/5 px-1 py-0.5 text-[11px] dark:bg-white/10">
            HANDOFF_RESOLVED
          </code>
          .
        </p>

        <div className="mt-4 rounded-store-sm border border-black/10 bg-black/[0.02] p-5 dark:border-white/10 dark:bg-white/[0.03]">
          <p className="font-montserrat text-xs uppercase tracking-widest text-[#4A4A4A] dark:text-white/60">
            Promedio de resolución ({days} días)
          </p>
          <p className="mt-2 font-barlow text-4xl font-extrabold text-[#1C1C1C] dark:text-white">
            {resolution.avgResolutionLabel ?? "Sin datos"}
          </p>
          <p className="mt-2 font-montserrat text-xs text-[#4A4A4A] dark:text-white/60">
            {resolution.resolvedCount > 0
              ? `Calculado sobre ${numero.format(resolution.resolvedCount)} ${
                  resolution.resolvedCount === 1 ? "escalamiento resuelto" : "escalamientos resueltos"
                } con marca de solicitud previa.`
              : "Todavía no hay escalamientos resueltos con marca de solicitud previa en esta ventana."}
          </p>
        </div>
      </section>
    </div>
  )
}
