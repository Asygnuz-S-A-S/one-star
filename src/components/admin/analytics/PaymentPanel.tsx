/** Panel «Pagos por pasarela» de la analítica del admin (sin estado). */

import Link from "next/link"
import type { PaymentOutcomeReport } from "@/server/services/payment-report.service"
import { dinero, formatoFechaHora, numero, Tabla, Tarjeta, Vacio } from "@/components/admin/analytics/AnalyticsUi"

const ETIQUETA_PASARELA: Record<string, string> = {
  epayco: "ePayco",
  addi: "Addi",
  mercadopago: "Mercado Pago",
}

function pasarela(metodo: string | null): string {
  if (!metodo) return "Sin pasarela"
  return ETIQUETA_PASARELA[metodo] ?? metodo
}

function tasa(valor: number | null): string {
  return valor === null ? "—" : `${valor.toLocaleString("es-CO")} %`
}

const ETIQUETA_REVISION: Record<string, string> = {
  late_approval: "Cobrado con el pedido cancelado",
  amount_mismatch: "Monto distinto al del pedido",
}

export function PanelPagos({ reporte }: { reporte: PaymentOutcomeReport }) {
  if (reporte.failed) {
    return (
      <Vacio>
        No se pudo calcular el reporte de pagos en este momento. El resto del panel no se afecta; revisa
        el registro del servidor.
      </Vacio>
    )
  }

  if (reporte.totals.total === 0) {
    return <Vacio>No hay pedidos en esta ventana.</Vacio>
  }

  const { totals } = reporte
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Tarjeta titulo="Pedidos" valor={numero.format(totals.total)} pie={`${numero.format(totals.approved)} pagados`} />
        <Tarjeta
          titulo="Rechazados"
          valor={numero.format(totals.rejected)}
          pie={`Tasa de rechazo ${tasa(totals.rejectionRate)}`}
        />
        <Tarjeta
          titulo="Sin pagar"
          valor={numero.format(totals.expired + totals.pending)}
          pie={`${numero.format(totals.expired)} vencidos · ${numero.format(totals.pending)} pendientes`}
        />
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left">
          <thead>
            <tr className="border-b border-black/10 font-montserrat text-[11px] uppercase tracking-wider text-[#4A4A4A] dark:border-white/10 dark:text-white/60">
              <th className="py-2 pr-4 font-semibold">Pasarela</th>
              <th className="px-3 py-2 text-right font-semibold">Pedidos</th>
              <th className="px-3 py-2 text-right font-semibold">Pagados</th>
              <th className="px-3 py-2 text-right font-semibold">Rechazados</th>
              <th className="px-3 py-2 text-right font-semibold">Sin pagar</th>
              <th className="py-2 pl-3 text-right font-semibold">Tasa de rechazo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black/5 font-montserrat text-sm dark:divide-white/10">
            {reporte.gateways.map((fila) => (
              <tr key={fila.paymentMethod ?? "sin-pasarela"}>
                <td className="py-2.5 pr-4 font-semibold text-[#1C1C1C] dark:text-white">
                  {pasarela(fila.paymentMethod)}
                </td>
                <td className="px-3 py-2.5 text-right text-[#4A4A4A] dark:text-white/80">{numero.format(fila.total)}</td>
                <td className="px-3 py-2.5 text-right text-[#4A4A4A] dark:text-white/80">{numero.format(fila.approved)}</td>
                <td className="px-3 py-2.5 text-right text-[#4A4A4A] dark:text-white/80">{numero.format(fila.rejected)}</td>
                <td className="px-3 py-2.5 text-right text-[#4A4A4A] dark:text-white/80">
                  {numero.format(fila.expired + fila.pending)}
                </td>
                <td className="py-2.5 pl-3 text-right font-barlow font-bold text-[#1C1C1C] dark:text-white">
                  {tasa(fila.rejectionRate)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <h3 className="font-barlow text-xs font-bold uppercase tracking-widest text-[#1C1C1C] dark:text-white">
            Motivos de rechazo
          </h3>
          {reporte.reasons.length === 0 ? (
            <Vacio>Sin rechazos en esta ventana.</Vacio>
          ) : (
            <Tabla
              filas={reporte.reasons.map((fila) => ({
                clave: `${fila.paymentMethod ?? ""}:${fila.reason ?? ""}`,
                etiqueta: `${pasarela(fila.paymentMethod)} · ${fila.reason ?? "Sin motivo registrado"}`,
                valor: numero.format(fila.orders),
              }))}
            />
          )}
        </div>

        <div>
          <h3 className="font-barlow text-xs font-bold uppercase tracking-widest text-[#1C1C1C] dark:text-white">
            Cobros para revisar a mano
          </h3>
          {reporte.reviews.length === 0 ? (
            <Vacio>Ningún cobro para revisar en esta ventana.</Vacio>
          ) : (
            <Tabla
              filas={reporte.reviews.map((fila) => ({
                clave: fila.id,
                etiqueta: (
                  <Link href={`/admin/pedidos/${fila.id}`} className="hover:underline">
                    #{fila.id.slice(-8).toUpperCase()} ·{" "}
                    {ETIQUETA_REVISION[fila.reviewReason ?? ""] ?? fila.reviewReason}
                    {fila.reviewAt ? ` · ${formatoFechaHora.format(fila.reviewAt)}` : ""}
                  </Link>
                ),
                valor: dinero(fila.total),
              }))}
            />
          )}
        </div>
      </div>
    </div>
  )
}
