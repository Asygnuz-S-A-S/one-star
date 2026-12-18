import type { Metadata } from "next"
import Link from "next/link"
import { requireAdmin } from "@/server/auth/require-admin"
import {
  ANALYTICS_WINDOWS,
  getAnalyticsDashboard,
  parseAnalyticsWindow,
  type CampaignRoasReport,
  type CampaignRoasRow,
} from "@/server/services/web-analytics.service"
import SyncAdSpendButton from "@/components/admin/SyncAdSpendButton"
import {
  dinero,
  formatoFechaHora,
  numero,
  Panel,
  SelectorVentana,
  Tabla,
  Tarjeta,
  Vacio,
} from "@/components/admin/analytics/AnalyticsUi"
import { PanelesEmbudo } from "@/components/admin/analytics/FunnelPanels"
import { PanelPagos } from "@/components/admin/analytics/PaymentPanel"
import { getPaymentOutcomeReport } from "@/server/services/payment-report.service"

export const metadata: Metadata = {
  title: "Analítica | Admin One Star",
}

export const dynamic = "force-dynamic"

const ETIQUETA_VENTANA: Record<number, string> = {
  1: "Hoy",
  7: "7 días",
  30: "30 días",
}

const formatoRoas = new Intl.NumberFormat("es-CO", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

function roasTexto(roas: number | null): string {
  return roas === null ? "—" : `${formatoRoas.format(roas)}x`
}

const ETIQUETA_ESTADO: Partial<Record<CampaignRoasRow["status"], { texto: string; ayuda: string }>> = {
  "sin-ventas": {
    texto: "Sin ventas",
    ayuda: "Hubo inversión en la ventana y ninguna venta pagada atribuida a la campaña.",
  },
  "sin-inversion": {
    texto: "Sin inversión cruzada",
    ayuda:
      "Ventas con un utm_id que no aparece en la inversión sincronizada: enlace de otra cuenta, mal etiquetado o tráfico orgánico.",
  },
  "sin-utm-id": {
    texto: "Sin utm_id",
    ayuda: "El enlace traía utm_campaign pero no utm_id: no se puede cruzar con la inversión.",
  },
}

function RoasPorCampana({ reporte }: { reporte: CampaignRoasReport }) {
  if (reporte.failed) {
    return (
      <Vacio>
        No se pudo calcular el ROAS en este momento. El resto del panel no se afecta; revisa el
        registro del servidor.
      </Vacio>
    )
  }

  if (!reporte.configured) {
    return (
      <Vacio>
        Falta conectar la cuenta publicitaria de Meta: el ID de la cuenta y un token con permiso{" "}
        <code className="rounded bg-black/5 px-1.5 py-0.5 text-xs dark:bg-white/10">ads_read</code>. Se
        configuran en{" "}
        <Link href="/admin/integraciones" className="font-semibold underline">
          Integraciones → Marketing
        </Link>
        .
      </Vacio>
    )
  }

  const { totals } = reporte
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="font-montserrat text-xs text-[#4A4A4A] dark:text-white/60">
          {reporte.lastSyncedAt
            ? `Inversión sincronizada por última vez: ${formatoFechaHora.format(reporte.lastSyncedAt)}.`
            : "Todavía no se ha sincronizado la inversión."}
        </p>
        <SyncAdSpendButton />
      </div>

      {reporte.rows.length === 0 ? (
        <Vacio>
          Sin inversión ni ventas atribuidas en esta ventana. Si hay campañas activas, sincroniza la
          inversión.
        </Vacio>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Tarjeta titulo="Inversión" valor={dinero(totals.spend)} pie="Campañas con gasto en COP" />
            <Tarjeta
              titulo="Ingresos atribuidos"
              valor={dinero(totals.attributedRevenue)}
              pie={`${numero.format(totals.attributedOrders)} pedidos de campañas con inversión`}
            />
            <Tarjeta
              titulo="ROAS"
              valor={roasTexto(totals.roas)}
              pie={
                totals.currencyMismatch
                  ? "Hay inversión en otra moneda que quedó por fuera"
                  : "Ingresos atribuidos / inversión"
              }
            />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left">
              <thead>
                <tr className="border-b border-black/10 font-montserrat text-[11px] uppercase tracking-wider text-[#4A4A4A] dark:border-white/10 dark:text-white/60">
                  <th className="py-2 pr-4 font-semibold">Campaña</th>
                  <th className="px-3 py-2 text-right font-semibold">Inversión</th>
                  <th className="px-3 py-2 text-right font-semibold">Ingresos</th>
                  <th className="px-3 py-2 text-right font-semibold">Pedidos</th>
                  <th className="py-2 pl-3 text-right font-semibold">ROAS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5 font-montserrat text-sm dark:divide-white/10">
                {reporte.rows.map((fila) => {
                  const estado = ETIQUETA_ESTADO[fila.status]
                  return (
                    <tr key={fila.key}>
                      <td className="py-2.5 pr-4">
                        <p className="font-semibold text-[#1C1C1C] dark:text-white">{fila.campaign}</p>
                        <p className="text-xs text-[#4A4A4A] dark:text-white/60">
                          {fila.campaignId ? `id ${fila.campaignId}` : null}
                          {estado && (
                            <span
                              title={estado.ayuda}
                              className="ml-2 inline-block rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300"
                            >
                              {estado.texto}
                            </span>
                          )}
                          {fila.currencyMismatch && (
                            <span
                              title="La inversión está en otra moneda que las ventas: no se calcula ROAS."
                              className="ml-2 inline-block rounded-full bg-black/5 px-2 py-0.5 text-[11px] font-semibold text-[#4A4A4A] dark:bg-white/10 dark:text-white/70"
                            >
                              Inversión en {fila.currency}
                            </span>
                          )}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-right text-[#4A4A4A] dark:text-white/80">
                        {fila.spend === null ? "—" : dinero(fila.spend, fila.currency ?? "COP")}
                      </td>
                      <td className="px-3 py-2.5 text-right font-barlow font-bold text-[#1C1C1C] dark:text-white">
                        {dinero(fila.revenue)}
                      </td>
                      <td className="px-3 py-2.5 text-right text-[#4A4A4A] dark:text-white/80">
                        {numero.format(fila.orders)}
                      </td>
                      <td className="py-2.5 pl-3 text-right">
                        <span
                          className={`inline-block rounded-full px-2 py-0.5 font-barlow text-xs font-bold ${
                            fila.roas === null
                              ? "bg-black/5 text-[#4A4A4A] dark:bg-white/10 dark:text-white/60"
                              : fila.roas >= 1
                                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                : "bg-red-500/15 text-red-700 dark:text-red-300"
                          }`}
                        >
                          {roasTexto(fila.roas)}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}

interface PageProps {
  searchParams: Promise<{ dias?: string }>
}

export default async function AdminAnaliticaPage({ searchParams }: PageProps) {
  await requireAdmin()
  const { dias } = await searchParams
  const ventana = parseAnalyticsWindow(dias)
  const [datos, pagos] = await Promise.all([
    getAnalyticsDashboard(ventana),
    getPaymentOutcomeReport(ventana),
  ])
  const { summary, funnel } = datos

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-barlow text-2xl font-extrabold uppercase tracking-tight text-[#1C1C1C] md:text-3xl dark:text-white">
            Analítica de la tienda
          </h1>
          <p className="mt-1 font-montserrat text-sm text-[#4A4A4A] dark:text-white/60">
            Medición propia, sin terceros. No se guarda IP ni user-agent completo.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/admin/analitica/carritos-abandonados"
            className="rounded-full border border-black/10 px-3 py-1.5 font-barlow text-xs font-bold uppercase tracking-widest text-[#1C1C1C] transition hover:bg-black/5 dark:border-white/10 dark:text-white dark:hover:bg-white/10"
          >
            Carritos abandonados →
          </Link>
          <SelectorVentana
            ruta="/admin/analitica"
            ventanas={ANALYTICS_WINDOWS}
            actual={ventana}
            etiquetas={ETIQUETA_VENTANA}
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tarjeta titulo="Personas" valor={numero.format(summary.visitors)} pie="Visitantes únicos" />
        <Tarjeta titulo="Visitas" valor={numero.format(summary.sessions)} pie="Sesiones" />
        <Tarjeta titulo="Páginas vistas" valor={numero.format(summary.events)} />
        <Tarjeta
          titulo="Fichas de producto"
          valor={numero.format(summary.productViews)}
          pie="Vistas de producto"
        />
      </div>

      <PanelesEmbudo reporte={funnel} />

      <Panel
        titulo="Pagos por pasarela"
        descripcion="Pedidos creados en la ventana según lo que respondió cada pasarela. La tasa de rechazo cuenta rechazados y fallidos sobre el total. Los motivos se guardan desde esta versión."
      >
        <PanelPagos reporte={pagos} />
      </Panel>

      <Panel
        titulo="Inversión y ROAS por campaña (Meta)"
        descripcion="Ventas pagadas atribuidas a cada campaña por su utm_id, contra lo invertido en Meta. Días calendario de Colombia: la ventana «Hoy» empieza a medianoche."
      >
        <RoasPorCampana reporte={datos.campaignRoas} />
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel titulo="Productos más vistos">
          {datos.topProducts.length === 0 ? (
            <Vacio>Todavía no hay vistas de producto en esta ventana.</Vacio>
          ) : (
            <Tabla
              filas={datos.topProducts.map((producto) => ({
                clave: producto.slug,
                etiqueta: (
                  <Link href={`/productos/${producto.slug}`} className="hover:underline">
                    {producto.slug}
                  </Link>
                ),
                valor: `${numero.format(producto.views)} vistas · ${numero.format(producto.people)} personas`,
              }))}
            />
          )}
        </Panel>

        <Panel
          titulo="Vieron y no compraron"
          descripcion="La lista accionable para retargeting: personas que miraron la ficha y no llegaron a comprar."
        >
          {datos.viewedNotPurchased.length === 0 ? (
            <Vacio>Sin datos todavía.</Vacio>
          ) : (
            <Tabla
              filas={datos.viewedNotPurchased.map((fila) => ({
                clave: fila.slug,
                etiqueta: (
                  <Link href={`/productos/${fila.slug}`} className="hover:underline">
                    {fila.slug}
                  </Link>
                ),
                valor: `${numero.format(fila.visits)} personas`,
              }))}
            />
          )}
        </Panel>

        <Panel titulo="Categorías más vistas">
          {datos.topCategories.length === 0 ? (
            <Vacio>Sin datos todavía.</Vacio>
          ) : (
            <Tabla
              filas={datos.topCategories.map((fila) => ({
                clave: fila.slug,
                etiqueta: fila.slug,
                valor: numero.format(fila.visits),
              }))}
            />
          )}
        </Panel>

        <Panel titulo="Filtros más usados" descripcion="Qué talla, color o marca busca la gente.">
          {datos.topFilters.length === 0 ? (
            <Vacio>Sin datos todavía.</Vacio>
          ) : (
            <Tabla
              filas={datos.topFilters.map((fila) => ({
                clave: `${fila.key}:${fila.value}`,
                etiqueta: `${fila.key}: ${fila.value}`,
                valor: numero.format(fila.uses),
              }))}
            />
          )}
        </Panel>

        <Panel titulo="Búsquedas" descripcion="Lo que la gente escribe en el buscador.">
          {datos.topSearches.length === 0 ? (
            <Vacio>Sin búsquedas en esta ventana.</Vacio>
          ) : (
            <Tabla
              filas={datos.topSearches.map((fila) => ({
                clave: fila.term,
                etiqueta: fila.term,
                valor: numero.format(fila.searches),
              }))}
            />
          )}
        </Panel>

        <Panel titulo="De dónde llegan" descripcion="Primer toque de cada visitante nuevo (UTM o referente).">
          {datos.trafficSources.length === 0 ? (
            <Vacio>Sin visitantes nuevos en esta ventana.</Vacio>
          ) : (
            <Tabla
              filas={datos.trafficSources.map((fila) => ({
                clave: `${fila.source}:${fila.medium ?? ""}`,
                etiqueta: fila.medium ? `${fila.source} · ${fila.medium}` : fila.source,
                valor: numero.format(fila.visitors),
              }))}
            />
          )}
        </Panel>
      </div>
    </div>
  )
}
