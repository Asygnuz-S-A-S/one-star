import type { Metadata } from "next"
import Link from "next/link"
import { requireAdmin } from "@/server/auth/require-admin"
import {
  getCheckoutRecoveryReport,
  parseRecoveryWindow,
  RECOVERY_LIST_LIMIT,
  RECOVERY_WINDOWS,
  type RecoveryOrderRow,
} from "@/server/services/checkout-recovery.service"
import {
  dinero,
  formatoFechaHora,
  numero,
  Panel,
  SelectorVentana,
  Tabla,
  Vacio,
} from "@/components/admin/analytics/AnalyticsUi"

export const metadata: Metadata = {
  title: "Carritos abandonados | Admin One Star",
}

export const dynamic = "force-dynamic"

const ETIQUETA_VENTANA: Record<number, string> = {
  1: "Hoy",
  7: "7 días",
  30: "30 días",
}

const COLOR_ESTADO: Record<RecoveryOrderRow["paymentStatus"], string> = {
  PENDING: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  REJECTED: "bg-red-500/15 text-red-700 dark:text-red-300",
  FAILED: "bg-red-500/15 text-red-700 dark:text-red-300",
  EXPIRED: "bg-black/5 text-[#4A4A4A] dark:bg-white/10 dark:text-white/60",
  APPROVED: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
}

function Productos({ items }: { items: RecoveryOrderRow["items"] }) {
  return (
    <ul className="space-y-0.5">
      {items.map((item, indice) => (
        <li key={`${item.slug}:${item.size ?? ""}:${indice}`} className="text-[#1C1C1C] dark:text-white/90">
          {item.name}
          <span className="text-xs text-[#4A4A4A] dark:text-white/60">
            {" "}
            {[item.size ? `T. ${item.size}` : null, item.color, `× ${item.quantity}`].filter(Boolean).join(" · ")}
          </span>
        </li>
      ))}
    </ul>
  )
}

function Utm({ fila }: { fila: RecoveryOrderRow }) {
  const partes = [
    fila.utmCampaign ? ["Campaña", fila.utmCampaign] : null,
    fila.utmTerm ? ["Conjunto", fila.utmTerm] : null,
    fila.utmContent ? ["Anuncio", fila.utmContent] : null,
  ].filter((parte): parte is [string, string] => parte !== null)
  if (partes.length === 0) return <span className="text-xs text-[#4A4A4A] dark:text-white/50">Directo</span>
  return (
    <dl className="space-y-0.5 text-xs">
      {partes.map(([nombre, valor]) => (
        <div key={nombre} className="flex gap-1">
          <dt className="text-[#4A4A4A] dark:text-white/50">{nombre}:</dt>
          <dd className="break-all text-[#1C1C1C] dark:text-white/90">{valor}</dd>
        </div>
      ))}
    </dl>
  )
}

interface PageProps {
  searchParams: Promise<{ dias?: string }>
}

/**
 * Pedidos sin pagar con nombre y teléfono para escribirles por WhatsApp.
 * Datos personales de clientes: solo Super Admin (requireAdmin sin área).
 */
export default async function CarritosAbandonadosPage({ searchParams }: PageProps) {
  await requireAdmin()
  const { dias } = await searchParams
  const ventana = parseRecoveryWindow(dias)
  const reporte = await getCheckoutRecoveryReport(ventana)
  const pendientesDeContacto = reporte.orders.filter((fila) => !fila.paidLater).length

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link
            href="/admin/analitica"
            className="font-montserrat text-xs text-[#4A4A4A] hover:underline dark:text-white/60"
          >
            ← Analítica
          </Link>
          <h1 className="mt-1 font-barlow text-2xl font-extrabold uppercase tracking-tight text-[#1C1C1C] md:text-3xl dark:text-white">
            Carritos abandonados
          </h1>
          <p className="mt-1 max-w-2xl font-montserrat text-sm text-[#4A4A4A] dark:text-white/60">
            Pedidos que se crearon en el checkout y no se pagaron (pendientes, rechazados, fallidos o
            vencidos). Datos personales: solo los ve el Super Admin.
          </p>
        </div>
        <SelectorVentana
          ruta="/admin/analitica/carritos-abandonados"
          ventanas={RECOVERY_WINDOWS}
          actual={ventana}
          etiquetas={ETIQUETA_VENTANA}
        />
      </div>

      <Panel
        titulo={`Pedidos sin pagar (${numero.format(reporte.total)})`}
        descripcion={
          <>
            {numero.format(pendientesDeContacto)} sin una compra posterior de la misma persona.
            {reporte.total > reporte.orders.length &&
              ` Se muestran los ${numero.format(RECOVERY_LIST_LIMIT)} más recientes.`}{" "}
            «Ya compró» = la misma persona (teléfono o correo) pagó otro pedido después: no hace falta
            escribirle.
          </>
        }
      >
        {reporte.orders.length === 0 ? (
          <Vacio>No hay pedidos sin pagar en esta ventana.</Vacio>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left">
              <thead>
                <tr className="border-b border-black/10 font-montserrat text-[11px] uppercase tracking-wider text-[#4A4A4A] dark:border-white/10 dark:text-white/60">
                  <th className="py-2 pr-3 font-semibold">Fecha</th>
                  <th className="px-3 py-2 font-semibold">Cliente</th>
                  <th className="px-3 py-2 font-semibold">Productos</th>
                  <th className="px-3 py-2 text-right font-semibold">Total</th>
                  <th className="px-3 py-2 font-semibold">Pago</th>
                  <th className="px-3 py-2 font-semibold">Origen (UTM)</th>
                  <th className="py-2 pl-3 text-right font-semibold">Contacto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5 font-montserrat text-sm dark:divide-white/10">
                {reporte.orders.map((fila) => (
                  <tr key={fila.id} className={fila.paidLater ? "opacity-60" : undefined}>
                    <td className="py-2.5 pr-3 align-top text-xs text-[#4A4A4A] dark:text-white/70">
                      {formatoFechaHora.format(fila.createdAt)}
                      <Link
                        href={`/admin/pedidos/${fila.id}`}
                        className="mt-0.5 block font-semibold text-[#1C1C1C] hover:underline dark:text-white"
                      >
                        #{fila.reference}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <p className="font-semibold text-[#1C1C1C] dark:text-white">{fila.customerName ?? "—"}</p>
                      <p className="text-xs text-[#4A4A4A] dark:text-white/60">{fila.phone ?? "Sin teléfono"}</p>
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <Productos items={fila.items} />
                    </td>
                    <td className="px-3 py-2.5 text-right align-top font-barlow font-bold text-[#1C1C1C] dark:text-white">
                      {dinero(fila.total)}
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <span
                        className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${COLOR_ESTADO[fila.paymentStatus]}`}
                      >
                        {fila.paymentStatusLabel}
                      </span>
                      {fila.orderStatus === "CANCELLED" && (
                        <p className="mt-0.5 text-[11px] text-[#4A4A4A] dark:text-white/50">Cerrado</p>
                      )}
                      {fila.paymentMethod && (
                        <p className="mt-0.5 text-[11px] uppercase text-[#4A4A4A] dark:text-white/50">
                          {fila.paymentMethod}
                        </p>
                      )}
                    </td>
                    <td className="max-w-[220px] px-3 py-2.5 align-top">
                      <Utm fila={fila} />
                    </td>
                    <td className="py-2.5 pl-3 text-right align-top">
                      {fila.paidLater ? (
                        <span className="inline-block rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                          Ya compró
                        </span>
                      ) : fila.whatsappUrl ? (
                        // Enlace externo (wa.me): next/link es solo para rutas internas.
                        <a
                          href={fila.whatsappUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-block rounded-full bg-[#25D366] px-3 py-1 font-barlow text-xs font-bold uppercase tracking-wider text-white hover:bg-[#1ebe5a]"
                        >
                          WhatsApp
                        </a>
                      ) : (
                        <span className="text-xs text-[#4A4A4A] dark:text-white/50">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel
        titulo="Fueron a pagar y no crearon pedido"
        descripcion="Personas anónimas que abrieron el checkout con productos y no llenaron el formulario, por campaña. No hay datos de contacto: solo cuántas son."
      >
        {reporte.checkoutWithoutOrder.length === 0 ? (
          <Vacio>Nadie se quedó en el formulario del checkout en esta ventana.</Vacio>
        ) : (
          <Tabla
            filas={reporte.checkoutWithoutOrder.map((fila) => ({
              clave: fila.campaign ?? "__directo",
              etiqueta: fila.campaign ?? "Directo / sin campaña",
              valor: `${numero.format(fila.visitors)} personas`,
            }))}
          />
        )}
      </Panel>
    </div>
  )
}
