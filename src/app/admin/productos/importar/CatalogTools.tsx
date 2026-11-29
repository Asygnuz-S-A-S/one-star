"use client"

import { useState, useTransition } from "react"
import { copyWebStockToStoresAction } from "./actions"

/** Descargar el catálogo actual y copiar el stock web a las tiendas, sin depender de nadie. */
export function CatalogTools() {
  const [confirming, setConfirming] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [pending, startTransition] = useTransition()

  function copyStock() {
    setMessage(null)
    startTransition(async () => {
      const result = await copyWebStockToStoresAction()
      setConfirming(false)
      setMessage(
        result.success && result.data
          ? { ok: true, text: `Listo: ${result.data.variantes} tallas copiadas a ${result.data.tiendas} tienda(s).` }
          : { ok: false, text: result.error ?? "No se pudo copiar el stock." }
      )
    })
  }

  return (
    <div className="mb-6 max-w-3xl rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-700">
      <p className="mb-3 font-medium text-gray-900">Catálogo actual y stock de tiendas</p>
      <div className="flex flex-wrap items-center gap-3">
        <a
          href="/admin/productos/exportar"
          download
          className="inline-flex min-h-11 items-center rounded-md border border-gray-300 px-4 font-medium text-gray-900 hover:bg-gray-50"
        >
          Descargar catálogo (.xlsx)
        </a>
        {!confirming ? (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            disabled={pending}
            className="inline-flex min-h-11 items-center rounded-md border border-gray-300 px-4 font-medium text-gray-900 hover:bg-gray-50 disabled:opacity-50"
          >
            Copiar stock web a las tiendas
          </button>
        ) : (
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-gray-900">
              Cada talla quedará en cada tienda con su stock web actual. ¿Continuar?
            </span>
            <button
              type="button"
              onClick={copyStock}
              disabled={pending}
              className="inline-flex min-h-11 items-center rounded-md bg-[#E31C23] px-4 font-medium text-white disabled:opacity-50"
            >
              {pending ? "Copiando…" : "Sí, copiar"}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              disabled={pending}
              className="inline-flex min-h-11 items-center rounded-md px-3 text-gray-600 hover:underline"
            >
              Cancelar
            </button>
          </span>
        )}
      </div>
      <p className="mt-3 text-xs text-gray-500">
        El Excel trae todos los productos y tallas con su stock web y el de cada tienda: edítalo y
        súbelo aquí mismo. Copiar el stock no cambia el stock web ni los precios.
      </p>
      {message && (
        <p className={`mt-3 text-sm ${message.ok ? "text-green-800" : "text-red-700"}`} role="status">
          {message.text}
        </p>
      )}
    </div>
  )
}
