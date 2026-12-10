import Link from "next/link"
import type { BotPendingHumanHandoff } from "@/server/services/lead-metrics.service"

interface BotPendingHandoffsPanelProps {
  pendingHandoffs: BotPendingHumanHandoff[]
  totalPendingCount: number
}

const numero = new Intl.NumberFormat("es-CO")

function formatTimestamp(iso: string): string {
  return new Date(iso).toLocaleString("es-CO", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export default function BotPendingHandoffsPanel({
  pendingHandoffs,
  totalPendingCount,
}: BotPendingHandoffsPanelProps) {
  if (pendingHandoffs.length === 0) {
    return (
      <section
        aria-label="Conversaciones esperando respuesta humana"
        className="rounded-store-sm border border-emerald-500/30 bg-emerald-50/50 p-4 dark:border-emerald-400/20 dark:bg-emerald-950/20"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="inline-flex h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-500"
              aria-hidden="true"
            />
            <div>
              <h2 className="font-barlow text-sm font-bold uppercase tracking-widest text-[#1C1C1C] dark:text-white">
                Cola de atención humana al día
              </h2>
              <p className="mt-0.5 font-montserrat text-xs text-[#4A4A4A] dark:text-white/70">
                No hay conversaciones esperando respuesta de asesora en este momento.
              </p>
            </div>
          </div>

          <Link
            href="/admin/leads?source=WHATSAPP"
            className="font-montserrat text-xs font-semibold text-[#1C1C1C] underline-offset-2 hover:underline dark:text-white"
          >
            Ver conversaciones en Leads →
          </Link>
        </div>
      </section>
    )
  }

  return (
    <section
      aria-label="Conversaciones esperando respuesta humana"
      className="overflow-hidden rounded-store-sm border-2 border-[#E31C23]/40 bg-white dark:border-[#E31C23]/50 dark:bg-white/5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E31C23]/15 bg-red-50/80 px-4 py-3 dark:bg-[#E31C23]/10">
        <div className="flex items-center gap-2.5">
          <span
            className="inline-flex h-2.5 w-2.5 shrink-0 rounded-full bg-[#E31C23]"
            aria-hidden="true"
          />
          <div>
            <h2 className="font-barlow text-sm font-bold uppercase tracking-widest text-[#1C1C1C] dark:text-white">
              Esperando respuesta humana ahora ({numero.format(totalPendingCount)})
            </h2>
            <p className="mt-0.5 font-montserrat text-xs text-[#4A4A4A] dark:text-white/70">
              Ordenadas desde la que más tiempo lleva esperando. Sin evento de resolución posterior.
            </p>
          </div>
        </div>

        <Link
          href="/admin/leads?needsHuman=true"
          className="font-montserrat text-xs font-semibold text-[#E31C23] underline-offset-2 hover:underline"
        >
          Gestionar en Leads →
        </Link>
      </div>

      <ul className="divide-y divide-black/5 dark:divide-white/10">
        {pendingHandoffs.map((item) => {
          const cleanPhone = (item.waPhone ?? "").replace(/\D/g, "")
          return (
            <li
              key={item.id}
              className="flex flex-col gap-3 px-4 py-3 md:flex-row md:items-center md:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-montserrat text-sm font-semibold text-[#1C1C1C] dark:text-white">
                    {item.name}
                  </span>
                  <span className="font-mono text-xs text-emerald-700 dark:text-emerald-400">
                    {cleanPhone ? `+${cleanPhone}` : "Sin número (usuario de WhatsApp)"}
                  </span>
                  <span className="inline-flex items-center rounded-full bg-[#E31C23]/10 px-2 py-0.5 font-barlow text-xs font-bold text-[#E31C23] dark:bg-[#E31C23]/20 dark:text-red-300">
                    Esperando {item.waitingLabel}
                  </span>
                  <span className="inline-flex items-center rounded-full bg-black/5 px-2 py-0.5 font-montserrat text-[11px] font-medium text-[#4A4A4A] dark:bg-white/10 dark:text-white/70">
                    {item.stageLabel}
                  </span>
                  {item.botPaused && (
                    <span className="inline-flex items-center rounded-full bg-amber-500/15 px-2 py-0.5 font-montserrat text-[11px] font-medium text-amber-800 dark:text-amber-300">
                      Bot pausado
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-montserrat text-xs text-[#4A4A4A] dark:text-white/60">
                  <span>
                    {item.handoffReason ? `Motivo: “${item.handoffReason}”` : "Sin motivo registrado"}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Desde {formatTimestamp(item.waitingSince)}</span>
                  {item.utmCampaign && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Campaña: {item.utmCampaign}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {cleanPhone && (
                  <a
                    href={`https://wa.me/${cleanPhone}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-9 items-center rounded-lg bg-emerald-600 px-3 py-1.5 font-montserrat text-xs font-semibold text-white transition-colors hover:bg-emerald-700"
                  >
                    Abrir WhatsApp
                  </a>
                )}
                <Link
                  href={`/admin/leads?needsHuman=true&q=${encodeURIComponent(item.waPhone ?? item.waUserId ?? item.name)}`}
                  className="inline-flex min-h-9 items-center rounded-lg border border-black/10 bg-white px-3 py-1.5 font-montserrat text-xs font-semibold text-[#1C1C1C] transition-colors hover:bg-black/5 dark:border-white/15 dark:bg-white/5 dark:text-white dark:hover:bg-white/10"
                >
                  Ver ficha
                </Link>
              </div>
            </li>
          )
        })}
      </ul>

      {totalPendingCount > pendingHandoffs.length && (
        <div className="border-t border-black/5 bg-black/[0.02] px-4 py-2 text-right dark:border-white/10 dark:bg-white/[0.02]">
          <Link
            href="/admin/leads?needsHuman=true"
            className="font-montserrat text-xs font-medium text-[#4A4A4A] hover:underline dark:text-white/70"
          >
            Mostrando las {pendingHandoffs.length} más antiguas de {numero.format(totalPendingCount)} — ver todas →
          </Link>
        </div>
      )}
    </section>
  )
}
