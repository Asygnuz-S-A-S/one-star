"use client"

import { useEffect, useState } from "react"
import { getPhotoDownloadBrandsAction } from "./actions"
import type { PhotoBrandOption } from "@/server/services/product-photo-download.service"

const LOAD_ERROR = "No se pudieron cargar las marcas. Recarga la página para intentarlo de nuevo."

const BUTTON_CLASS =
  "inline-flex min-h-11 items-center rounded-md border border-gray-300 px-4 font-medium text-gray-900"

/** Bajar en ZIP las fotos de los productos publicados, de todas las marcas o de una. */
export function PhotoDownload() {
  const [brands, setBrands] = useState<PhotoBrandOption[] | null>(null)
  const [brandId, setBrandId] = useState("")
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    getPhotoDownloadBrandsAction()
      .then((result) => {
        if (!active) return
        if (result.success && result.data) setBrands(result.data)
        else setError(result.error ?? LOAD_ERROR)
      })
      .catch(() => {
        if (active) setError(LOAD_ERROR)
      })
    return () => {
      active = false
    }
  }, [])

  const empty = brands !== null && brands.length === 0
  const ready = brands !== null && !empty && !error
  const href = brandId
    ? `/admin/productos/fotos?marca=${encodeURIComponent(brandId)}`
    : "/admin/productos/fotos"
  const placeholder = error
    ? "Marcas no disponibles"
    : empty
      ? "No hay productos publicados con fotos"
      : "Cargando marcas…"

  return (
    <div className="mb-6 max-w-3xl rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-700">
      <p className="mb-3 font-medium text-gray-900">Fotos de producto</p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2">
          <span className="sr-only">Marca</span>
          <select
            value={brandId}
            onChange={(event) => setBrandId(event.target.value)}
            disabled={!ready}
            className="min-h-11 rounded-md border border-gray-300 bg-white px-3 text-gray-900 disabled:opacity-50"
          >
            <option value="">{ready ? "Todas las marcas" : placeholder}</option>
            {ready &&
              brands.map((brand) => (
                <option key={brand.id} value={brand.id}>
                  {brand.name} ({brand.products} {brand.products === 1 ? "producto" : "productos"})
                </option>
              ))}
          </select>
        </label>
        {ready ? (
          // Enlace normal a la ruta del ZIP (no <Link>: es una descarga, no una página). Sin el
          // atributo `download`: el ZIP baja igual por su Content-Disposition, y si el servidor
          // responde un error (límite por hora, sin fotos) se ve su mensaje.
          <a href={href} className={`${BUTTON_CLASS} hover:bg-gray-50`}>
            Descargar fotos (.zip)
          </a>
        ) : (
          <span aria-disabled="true" className={`${BUTTON_CLASS} cursor-not-allowed opacity-50`}>
            Descargar fotos (.zip)
          </span>
        )}
      </div>
      <p className="mt-3 text-xs text-gray-500">
        Trae las fotos de los productos publicados en la web: una carpeta por marca y otra por
        producto, con las fotos numeradas en el orden de la tienda (la 01 es la principal). Todas
        las marcas juntas pueden pesar más de 100 MB y tardar unos minutos. Si alguna foto no se
        puede bajar, queda anotada en un archivo .txt dentro del ZIP.
      </p>
      {error && (
        <p className="mt-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
