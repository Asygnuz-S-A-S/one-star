import type { Metadata } from "next"
import Link from "next/link"
import { requireAdmin } from "@/server/auth/require-admin"
import {
  BOT_METRICS_WINDOWS,
  getBotMetricsDashboard,
  parseBotMetricsWindow,
} from "@/server/services/lead-metrics.service"
import BotPendingHandoffsPanel from "@/components/admin/bot/BotPendingHandoffsPanel"
import BotStageFunnelPanel from "@/components/admin/bot/BotStageFunnelPanel"
import BotCampaignsTable from "@/components/admin/bot/BotCampaignsTable"
import BotServiceQualitySection from "@/components/admin/bot/BotServiceQualitySection"

export const metadata: Metadata = {
  title: "Bot WhatsApp | Admin One Star",
}

export const dynamic = "force-dynamic"

const numero = new Intl.NumberFormat("es-CO")
const moneda = new Intl.NumberFormat("es-CO", {
  style: "currency",
  currency: "COP",
  maximumFractionDigits: 0,
})

const ETIQUETA_VENTANA: Record<number, string> = {
  7: "7 días",
  30: "30 días",
  90: "90 días",
}

function Tarjeta({ titulo, valor, pie }: { titulo: string; valor: string; pie?: string }) {
  return (
    <div className="rounded-store-sm border border-black/10 bg-white p-4 dark:border-white/10 dark:bg-white/5">
      <p className="font-montserrat text-xs uppercase tracking-widest text-[#4A4A4A] dark:text-white/60">
        {titulo}
      </p>
      <p className="mt-2 font-barlow text-3xl font-extrabold text-[#1C1C1C] dark:text-white">{valor}</p>
      {pie && <p className="mt-1 font-montserrat text-xs text-[#4A4A4A] dark:text-white/60">{pie}</p>}
    </div>
  )
}

interface PageProps {
  searchParams: Promise<{ dias?: string }>
}

export default async function AdminBotPage({ searchParams }: PageProps) {
  await requireAdmin()
  const { dias } = await searchParams
  const ventana = parseBotMetricsWindow(dias)
  const datos = await getBotMetricsDashboard(ventana)
  const { summary } = datos

  return (
    <div className="space-y-6 p-4 sm:p-6 md:p-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-barlow text-2xl font-extrabold uppercase tracking-tight text-[#1C1C1C] md:text-3xl dark:text-white">
            Métricas del bot de WhatsApp
          </h1>
          <p className="mt-1 font-montserrat text-sm text-[#4A4A4A] dark:text-white/60">
            Conversaciones, atribución de pauta, ventas atribuibles y calidad de atención humana.
          </p>
        </div>

        <nav
          aria-label="Ventana de tiempo"
          className="flex gap-1 rounded-full border border-black/10 bg-white p-1 dark:border-white/10 dark:bg-white/5"
        >
          {BOT_METRICS_WINDOWS.map((opcion) => (
            <Link
              key={opcion}
              href={`/admin/bot?dias=${opcion}`}
              className={`rounded-full px-3 py-1 font-barlow text-xs font-bold uppercase tracking-widest transition ${
                opcion === ventana
                  ? "bg-[#1C1C1C] text-white dark:bg-white dark:text-black"
                  : "text-[#4A4A4A] hover:bg-black/5 dark:text-white/60 dark:hover:bg-white/10"
              }`}
            >
              {ETIQUETA_VENTANA[opcion]}
            </Link>
          ))}
        </nav>
      </div>

      {/* Lo más accionable arriba: conversaciones esperando respuesta humana en tiempo real */}
      <BotPendingHandoffsPanel
        pendingHandoffs={datos.pendingHandoffs}
        totalPendingCount={summary.pendingHumanNow}
      />

      {/* Tarjetas de resumen */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tarjeta
          titulo="Conversaciones nuevas"
          valor={numero.format(summary.newConversations)}
          pie={`Creadas en los últimos ${ventana} días`}
        />
        <Tarjeta
          titulo="Conversaciones activas"
          valor={numero.format(summary.activeConversations)}
          pie="Con interacción en la ventana"
        />
        <Tarjeta
          titulo="Desde pauta (CTWA)"
          valor={numero.format(summary.fromAds)}
          pie={`${summary.adsShare}% de activas · anuncio pagado`}
        />
        <Tarjeta
          titulo="Pidieron humano"
          valor={numero.format(summary.requestedHuman)}
          pie={`${numero.format(summary.pendingHumanNow)} esperando ahora`}
        />
        <Tarjeta
          titulo="Pausadas por asesora"
          valor={numero.format(summary.botPausedCount)}
          pie="Conversaciones con bot pausado"
        />
        <Tarjeta
          titulo="Bajas (opt-out)"
          valor={numero.format(summary.optedOutCount)}
          pie="Pidieron no recibir mensajes"
        />
        <Tarjeta
          titulo="Ingresos del bot"
          valor={moneda.format(summary.paidRevenue)}
          pie={`${numero.format(summary.paidOrdersCount)} ${
            summary.paidOrdersCount === 1 ? "pedido pagado" : "pedidos pagados"
          }`}
        />
        <Tarjeta
          titulo="Tasa de conversión"
          valor={`${summary.conversionRate}%`}
          pie={`${numero.format(summary.convertingLeadsCount)} de ${numero.format(
            summary.activeConversations,
          )} con pedido pagado`}
        />
      </div>

      {/* Embudo por etapa */}
      <BotStageFunnelPanel steps={datos.stageFunnel} />

      {/* Rendimiento por campaña */}
      <BotCampaignsTable campaigns={datos.campaigns} />

      {/* Calidad de atención */}
      <BotServiceQualitySection
        handoffReasons={datos.handoffReasons}
        resolution={datos.resolution}
        days={ventana}
      />

      <p className="font-montserrat text-xs text-[#4A4A4A] dark:text-white/50">
        Nota: los pedidos e ingresos solo suman órdenes vinculadas a un lead con pago aprobado (
        <code className="rounded bg-black/5 px-1 py-0.5 text-[11px] dark:bg-white/10">
          paymentStatus = APPROVED
        </code>
        ) y no canceladas. La cola de espera humana muestra el estado actual en tiempo real, sin
        recortar por ventana.
      </p>
    </div>
  )
}
