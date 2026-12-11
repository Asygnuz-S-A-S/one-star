/** Piezas visuales compartidas por las páginas de analítica del admin (sin estado). */

import Link from "next/link"

export const numero = new Intl.NumberFormat("es-CO")

export const formatoFechaHora = new Intl.DateTimeFormat("es-CO", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/Bogota",
})

/** Pesos sin decimales; otra moneda (la cuenta de Meta puede no estar en COP) con dos. */
export function dinero(valor: number, moneda = "COP"): string {
  try {
    return new Intl.NumberFormat("es-CO", {
      style: "currency",
      currency: moneda,
      maximumFractionDigits: moneda === "COP" ? 0 : 2,
    }).format(valor)
  } catch {
    return `${numero.format(valor)} ${moneda}`
  }
}

export function Tarjeta({ titulo, valor, pie }: { titulo: string; valor: string; pie?: string }) {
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

export function Panel({
  titulo,
  descripcion,
  children,
}: {
  titulo: string
  descripcion?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="rounded-store-sm border border-black/10 bg-white p-4 dark:border-white/10 dark:bg-white/5">
      <h2 className="font-barlow text-sm font-bold uppercase tracking-widest text-[#1C1C1C] dark:text-white">
        {titulo}
      </h2>
      {descripcion && (
        <p className="mt-1 font-montserrat text-xs text-[#4A4A4A] dark:text-white/60">{descripcion}</p>
      )}
      <div className="mt-3">{children}</div>
    </section>
  )
}

export function Vacio({ children }: { children: React.ReactNode }) {
  return (
    <p className="py-6 text-center font-montserrat text-sm text-[#4A4A4A] dark:text-white/50">{children}</p>
  )
}

export function Tabla({ filas }: { filas: { clave: string; etiqueta: React.ReactNode; valor: string }[] }) {
  return (
    <ul className="divide-y divide-black/5 dark:divide-white/10">
      {filas.map((fila) => (
        <li key={fila.clave} className="flex items-center justify-between gap-3 py-2">
          <span className="min-w-0 truncate font-montserrat text-sm text-[#1C1C1C] dark:text-white/90">
            {fila.etiqueta}
          </span>
          <span className="shrink-0 font-barlow text-sm font-bold text-[#1C1C1C] dark:text-white">
            {fila.valor}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** Selector de ventana (Hoy / 7 / 30 días) como enlaces. */
export function SelectorVentana({
  ruta,
  ventanas,
  actual,
  etiquetas,
}: {
  ruta: string
  ventanas: readonly number[]
  actual: number
  etiquetas: Record<number, string>
}) {
  return (
    <nav className="flex gap-1 rounded-full border border-black/10 p-1 dark:border-white/10">
      {ventanas.map((dias) => (
        <Link
          key={dias}
          href={`${ruta}?dias=${dias}`}
          className={`rounded-full px-3 py-1 font-barlow text-xs font-bold uppercase tracking-widest transition ${
            dias === actual
              ? "bg-[#1C1C1C] text-white dark:bg-white dark:text-black"
              : "text-[#4A4A4A] hover:bg-black/5 dark:text-white/60 dark:hover:bg-white/10"
          }`}
        >
          {etiquetas[dias] ?? `${dias} días`}
        </Link>
      ))}
    </nav>
  )
}
