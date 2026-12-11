import Link from "next/link"
import type {
  FunnelBreakdownView,
  FunnelReport,
  FunnelStepView,
} from "@/server/services/funnel-analytics.service"
import { PAYMENT_ERRORS_DAYS } from "@/server/services/funnel-analytics.service"
import { formatoFechaHora, numero, Panel, Tabla, Vacio } from "./AnalyticsUi"

/** Embudo completo y sus cortes. Componentes de servidor, sin estado. */

const formatoFecha = new Intl.DateTimeFormat("es-CO", {
  dateStyle: "medium",
  timeZone: "America/Bogota",
})

function pct(valor: number): string {
  return `${new Intl.NumberFormat("es-CO", { maximumFractionDigits: 1 }).format(valor)}%`
}

function AvisoMedicion({ reporte }: { reporte: FunnelReport }) {
  if (reporte.failed) {
    return (
      <p className="rounded-store-sm bg-red-500/10 px-3 py-2 font-montserrat text-xs text-red-800 dark:text-red-300">
        No se pudo calcular el embudo en este momento. El resto del panel no se afecta; revisa el
        registro del servidor ([analitica]).
      </p>
    )
  }
  if (!reporte.measuredSince) {
    return (
      <p className="rounded-store-sm bg-amber-500/10 px-3 py-2 font-montserrat text-xs text-amber-900 dark:text-amber-200">
        Todavía no llega ningún evento de «agregar al carrito» ni «ir a pagar». Los pasos 2 a 5
        aparecerán cuando la tienda con la medición nueva reciba visitas.
      </p>
    )
  }
  if (reporte.clamped) {
    return (
      <p className="rounded-store-sm bg-amber-500/10 px-3 py-2 font-montserrat text-xs text-amber-900 dark:text-amber-200">
        El embudo completo se mide desde el {formatoFecha.format(reporte.measuredSince)}: la ventana se
        cuenta desde ahí para no comparar pasos medidos con pasos que todavía no existían.
      </p>
    )
  }
  return null
}

/** Las seis etapas como barras: ancho = % de quienes vieron producto. */
export function EmbudoCompleto({ reporte }: { reporte: FunnelReport }) {
  return (
    <div className="space-y-3">
      <AvisoMedicion reporte={reporte} />
      <ol className="space-y-2">
        {reporte.steps.map((paso, indice) => (
          <li key={paso.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1">
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="font-barlow text-xs font-bold text-[#4A4A4A] dark:text-white/50">
                {indice + 1}
              </span>
              <span className="truncate font-montserrat text-sm font-semibold text-[#1C1C1C] dark:text-white">
                {paso.label}
              </span>
            </div>
            <div className="text-right">
              <span className="font-barlow text-lg font-extrabold text-[#1C1C1C] dark:text-white">
                {numero.format(paso.people)}
              </span>
            </div>
            <div className="col-span-2">
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-black/5 dark:bg-white/10">
                <div
                  className="h-full rounded-full bg-[#1C1C1C] dark:bg-white"
                  style={{ width: `${Math.min(100, Math.max(paso.people > 0 ? 1 : 0, paso.fromFirst))}%` }}
                />
              </div>
              <p className="mt-1 font-montserrat text-xs text-[#4A4A4A] dark:text-white/60">
                {paso.fromPrevious === null ? (
                  "Punto de partida"
                ) : (
                  <>
                    {pct(paso.fromPrevious)} del paso anterior
                    {paso.drop !== null && paso.drop > 0 && (
                      <span className="ml-2 font-semibold text-red-700 dark:text-red-300">
                        −{pct(paso.drop)} se quedan aquí
                      </span>
                    )}
                    <span className="ml-2 text-[#4A4A4A]/70 dark:text-white/40">
                      · {pct(paso.fromFirst)} del total
                    </span>
                  </>
                )}
              </p>
            </div>
          </li>
        ))}
      </ol>
      <p className="font-montserrat text-xs text-[#4A4A4A] dark:text-white/50">
        Personas distintas. Cada paso cuenta a quien llegó a él o más lejos: si alguien compró por un
        enlace directo de WhatsApp también cuenta como que vio el producto. «Compraron» es pago
        aprobado (pedido de la tienda), no solo haber vuelto de la pasarela.
      </p>
    </div>
  )
}

const ENCABEZADOS_PASOS = ["Vieron", "Carrito", "A pagar", "Pedido", "Abrió pago", "Compraron"]

function CeldaPaso({ paso, destacar }: { paso: FunnelStepView; destacar?: boolean }) {
  return (
    <td className="px-2 py-2.5 text-right align-top">
      <span
        className={
          destacar
            ? "font-barlow font-bold text-[#1C1C1C] dark:text-white"
            : "text-[#1C1C1C] dark:text-white/90"
        }
      >
        {numero.format(paso.people)}
      </span>
      {paso.fromPrevious !== null && (
        <span className="block text-[11px] text-[#4A4A4A]/80 dark:text-white/50">{pct(paso.fromPrevious)}</span>
      )}
    </td>
  )
}

function etiquetaFila(fila: FunnelBreakdownView, dimension: "campaign" | "term" | "content") {
  const principal =
    dimension === "campaign" ? fila.campaign : dimension === "term" ? fila.term : fila.content
  const detalle =
    dimension === "campaign"
      ? [fila.source, fila.medium].filter(Boolean).join(" · ")
      : dimension === "term"
        ? fila.campaign
          ? `Campaña ${fila.campaign}`
          : "Sin campaña"
        : [fila.campaign ? `Campaña ${fila.campaign}` : null, fila.term ? `conjunto ${fila.term}` : null]
            .filter(Boolean)
            .join(" · ")
  return (
    <>
      <p className="break-all font-semibold text-[#1C1C1C] dark:text-white">{principal ?? "—"}</p>
      {detalle && <p className="text-xs text-[#4A4A4A] dark:text-white/60">{detalle}</p>}
    </>
  )
}

/** Tabla del embudo partida por campaña, conjunto o anuncio. */
export function EmbudoPorDimension({
  filas,
  dimension,
  titulo,
}: {
  filas: FunnelBreakdownView[]
  dimension: "campaign" | "term" | "content"
  titulo: string
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[820px] text-left">
        <thead>
          <tr className="border-b border-black/10 font-montserrat text-[11px] uppercase tracking-wider text-[#4A4A4A] dark:border-white/10 dark:text-white/60">
            <th className="py-2 pr-4 font-semibold">{titulo}</th>
            <th className="px-2 py-2 text-right font-semibold">Visitantes</th>
            {ENCABEZADOS_PASOS.map((encabezado) => (
              <th key={encabezado} className="px-2 py-2 text-right font-semibold">
                {encabezado}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-black/5 font-montserrat text-sm dark:divide-white/10">
          {filas.map((fila) => (
            <tr key={fila.key}>
              <td className="max-w-[260px] py-2.5 pr-4 align-top">{etiquetaFila(fila, dimension)}</td>
              <td className="px-2 py-2.5 text-right align-top font-barlow font-bold text-[#1C1C1C] dark:text-white">
                {numero.format(fila.visitors)}
              </td>
              {fila.steps.map((paso) => (
                <CeldaPaso key={paso.key} paso={paso} destacar={paso.key === "purchased"} />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 font-montserrat text-[11px] text-[#4A4A4A] dark:text-white/50">
        Debajo de cada número: % del paso anterior. Se agrupa por la UTM con que llegó la persona por
        primera vez.
      </p>
    </div>
  )
}

export function PanelesEmbudo({ reporte }: { reporte: FunnelReport }) {
  return (
    <>
      <Panel
        titulo="Embudo completo"
        descripcion="De ver un producto a pagar: personas distintas por paso y cuántas se quedan en cada uno."
      >
        <EmbudoCompleto reporte={reporte} />
      </Panel>

      <Panel
        titulo="Embudo por campaña (utm_campaign)"
        descripcion="El mismo embudo para quienes llegaron por cada campaña."
      >
        {reporte.byCampaign.length === 0 ? (
          <Vacio>
            Todavía no hay visitas con utm_campaign en esta ventana. Agrega{" "}
            <code className="rounded bg-black/5 px-1.5 py-0.5 text-xs dark:bg-white/10">
              ?utm_source=...&amp;utm_medium=...&amp;utm_campaign=...
            </code>{" "}
            en los enlaces de tus campañas.
          </Vacio>
        ) : (
          <EmbudoPorDimension filas={reporte.byCampaign} dimension="campaign" titulo="Campaña" />
        )}
      </Panel>

      <Panel
        titulo="Embudo por conjunto de anuncios (utm_term)"
        descripcion="Meta lo llena con el id del conjunto ({{adset.id}}). Búscalo en el administrador de anuncios."
      >
        {reporte.byTerm.length === 0 ? (
          <Vacio>Sin visitas con utm_term en esta ventana.</Vacio>
        ) : (
          <EmbudoPorDimension filas={reporte.byTerm} dimension="term" titulo="Conjunto" />
        )}
      </Panel>

      <Panel
        titulo="Embudo por anuncio (utm_content)"
        descripcion="Meta lo llena con el id del anuncio ({{ad.id}}). Sirve para ver qué creativo trae gente que sí compra."
      >
        {reporte.byContent.length === 0 ? (
          <Vacio>Sin visitas con utm_content en esta ventana.</Vacio>
        ) : (
          <EmbudoPorDimension filas={reporte.byContent} dimension="content" titulo="Anuncio" />
        )}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          titulo="Agregados al carrito sin compra"
          descripcion="Productos que la gente metió a la bolsa y no compró en la ventana. Buenos candidatos para retargeting o un empujón por WhatsApp."
        >
          {reporte.cartNotPurchased.length === 0 ? (
            <Vacio>Sin datos todavía.</Vacio>
          ) : (
            <Tabla
              filas={reporte.cartNotPurchased.map((fila) => ({
                clave: fila.slug,
                etiqueta: (
                  <Link href={`/productos/${fila.slug}`} className="hover:underline">
                    {fila.slug}
                  </Link>
                ),
                valor: `${numero.format(fila.people)} personas · ${numero.format(fila.units)} und.`,
              }))}
            />
          )}
        </Panel>

        <Panel
          titulo={`Errores de pago (últimos ${PAYMENT_ERRORS_DAYS} días)`}
          descripcion="Cuando la pasarela no carga o no abre. Siempre mira la última semana, sin importar la ventana elegida."
        >
          {reporte.paymentErrors.length === 0 ? (
            <Vacio>Sin errores de pago en la última semana.</Vacio>
          ) : (
            <ul className="divide-y divide-black/5 dark:divide-white/10">
              {reporte.paymentErrors.map((fila) => (
                <li key={`${fila.provider}:${fila.reason}`} className="py-2">
                  <div className="flex items-center justify-between gap-3">
                    <span className="min-w-0 font-montserrat text-sm text-[#1C1C1C] dark:text-white/90">
                      {fila.label}
                      <span className="ml-2 text-xs uppercase text-[#4A4A4A] dark:text-white/50">
                        {fila.provider}
                      </span>
                    </span>
                    <span className="shrink-0 font-barlow text-sm font-bold text-[#1C1C1C] dark:text-white">
                      {numero.format(fila.events)} · {numero.format(fila.people)} personas
                    </span>
                  </div>
                  <p className="mt-0.5 font-montserrat text-xs text-[#4A4A4A] dark:text-white/60">
                    {fila.lastAt ? `Último: ${formatoFechaHora.format(fila.lastAt)}` : null}
                    {fila.lastDetail ? ` · ${fila.lastDetail}` : null}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {reporte.paymentReturns.length > 0 && (
            <div className="mt-4 border-t border-black/5 pt-3 dark:border-white/10">
              <p className="font-montserrat text-xs font-semibold uppercase tracking-wider text-[#4A4A4A] dark:text-white/60">
                Volvieron de la pasarela (en la ventana)
              </p>
              <Tabla
                filas={reporte.paymentReturns.map((fila) => ({
                  clave: fila.status,
                  etiqueta: fila.label,
                  valor: `${numero.format(fila.people)} personas`,
                }))}
              />
            </div>
          )}
        </Panel>
      </div>
    </>
  )
}
