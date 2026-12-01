import type { BotStageFunnelStep } from "@/server/services/lead-metrics.service"

interface BotStageFunnelPanelProps {
  steps: BotStageFunnelStep[]
}

const numero = new Intl.NumberFormat("es-CO")

function formatDropOff(dropOff: number | null, isFirst: boolean): {
  label: string
  tone: string
} {
  if (isFirst) {
    return {
      label: "Base del embudo",
      tone: "bg-black/5 text-[#4A4A4A] dark:bg-white/10 dark:text-white/60",
    }
  }
  if (dropOff === null) {
    return {
      label: "Sin etapa previa",
      tone: "bg-black/5 text-[#4A4A4A] dark:bg-white/10 dark:text-white/60",
    }
  }
  if (dropOff > 0) {
    return {
      label: `−${dropOff}% caída`,
      tone: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
    }
  }
  if (dropOff === 0) {
    return {
      label: "0% caída",
      tone: "bg-black/5 text-[#4A4A4A] dark:bg-white/10 dark:text-white/70",
    }
  }
  return {
    label: `+${Math.abs(dropOff)}% vs anterior`,
    tone: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  }
}

export default function BotStageFunnelPanel({ steps }: BotStageFunnelPanelProps) {
  const maxCount = Math.max(...steps.map((step) => step.count), 0)
  const totalCount = steps.reduce((acc, step) => acc + step.count, 0)

  return (
    <section className="rounded-store-sm border border-black/10 bg-white p-4 dark:border-white/10 dark:bg-white/5">
      <h2 className="font-barlow text-sm font-bold uppercase tracking-widest text-[#1C1C1C] dark:text-white">
        Embudo por etapa
      </h2>
      <p className="mt-1 font-montserrat text-xs text-[#4A4A4A] dark:text-white/60">
        Distribución actual por etapa de <code className="rounded bg-black/5 px-1 py-0.5 text-[11px] dark:bg-white/10">LeadStage</code> en
        el orden del esquema, con la variación porcentual respecto a la etapa anterior.
      </p>

      {totalCount === 0 ? (
        <p className="py-6 text-center font-montserrat text-sm text-[#4A4A4A] dark:text-white/50">
          Todavía no hay conversaciones registradas en esta ventana.
        </p>
      ) : (
        <div className="mt-4 space-y-3">
          {steps.map((step, index) => {
            const widthPct = maxCount > 0 ? Math.max((step.count / maxCount) * 100, step.count > 0 ? 4 : 0) : 0
            const badge = formatDropOff(step.dropOffFromPrevious, index === 0)
            const barColor =
              step.stage === "COMPRO"
                ? "bg-emerald-600 dark:bg-emerald-400"
                : step.stage === "ABANDONO"
                  ? "bg-amber-500 dark:bg-amber-400"
                  : "bg-[#1C1C1C] dark:bg-white"

            return (
              <div key={step.stage} className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-barlow text-sm font-bold uppercase tracking-wide text-[#1C1C1C] dark:text-white">
                      {step.label}
                    </span>
                    <span className="font-mono text-[11px] text-[#4A4A4A]/70 dark:text-white/40">
                      {step.stage}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className={`inline-block rounded-full px-2 py-0.5 font-barlow text-xs font-bold ${badge.tone}`}>
                      {badge.label}
                    </span>
                    <span className="min-w-[5.5rem] text-right font-barlow text-sm font-extrabold text-[#1C1C1C] dark:text-white">
                      {numero.format(step.count)}{" "}
                      <span className="font-montserrat text-xs font-normal text-[#4A4A4A] dark:text-white/60">
                        ({step.shareOfTotal}%)
                      </span>
                    </span>
                  </div>
                </div>

                <div className="h-2 w-full overflow-hidden rounded-full bg-black/5 dark:bg-white/10">
                  <div
                    className={`h-full rounded-full transition-all ${barColor}`}
                    style={{ width: `${widthPct}%` }}
                  />
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
