"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import MediaLibraryModal from "./MediaLibraryModal"
import {
  createSizeGuideAction,
  deleteSizeGuideAction,
  updateSizeGuideAction,
} from "@/server/actions/size-guide.actions"
import type { SizeGuideDTO } from "@/server/services/size-guide.service"

interface BrandOption {
  id: string
  name: string
}

interface SizeGuideManagerProps {
  guides: SizeGuideDTO[]
  brands: BrandOption[]
}

interface FormState {
  name: string
  brandId: string
  imageUrl: string
  chartText: string
  note: string
  references: string
  isActive: boolean
}

const EMPTY_FORM: FormState = { name: "", brandId: "", imageUrl: "", chartText: "", note: "", references: "", isActive: true }

const inputClass =
  "w-full border border-gray-200 rounded-lg px-3 py-2 text-sm text-[#1C1C1C] bg-white " +
  "focus:outline-none focus:ring-2 focus:ring-[#E31C23] placeholder:text-gray-400"

export default function SizeGuideManager({ guides, brands }: SizeGuideManagerProps) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [uploading, setUploading] = useState(false)

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }))
  }

  function openNew() {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setError(null)
    setIsOpen(true)
  }

  function openEdit(guide: SizeGuideDTO) {
    setEditingId(guide.id)
    setForm({
      name: guide.name,
      brandId: guide.brandId ?? "",
      imageUrl: guide.imageUrl,
      chartText: guide.chartText ?? "",
      note: guide.note ?? "",
      references: guide.references.join(", "),
      isActive: guide.isActive,
    })
    setError(null)
    setIsOpen(true)
  }

  async function handleUpload(file: File) {
    setUploading(true)
    setError(null)
    const fd = new FormData()
    fd.append("file", file)
    try {
      const res = await fetch("/api/upload", { method: "POST", body: fd })
      const data = await res.json()
      if (res.ok) set("imageUrl", data.url)
      else setError(data.error ?? "No se pudo subir la imagen.")
    } catch {
      setError("Error de red al subir la imagen.")
    } finally {
      setUploading(false)
    }
  }

  function handleSave() {
    const fd = new FormData()
    fd.set("name", form.name)
    fd.set("brandId", form.brandId)
    fd.set("imageUrl", form.imageUrl)
    fd.set("chartText", form.chartText)
    fd.set("note", form.note)
    fd.set("references", form.references)
    fd.set("isActive", String(form.isActive))
    setError(null)
    startTransition(async () => {
      const result = editingId ? await updateSizeGuideAction(editingId, fd) : await createSizeGuideAction(fd)
      if (!result.success) {
        setError(result.error ?? "No se pudo guardar la guía.")
        return
      }
      setIsOpen(false)
      setEditingId(null)
      router.refresh()
    })
  }

  function handleDelete(guide: SizeGuideDTO) {
    if (!window.confirm(`¿Eliminar la guía "${guide.name}"? Sus referencias vuelven a usar la guía de la marca.`)) return
    setError(null)
    startTransition(async () => {
      const result = await deleteSizeGuideAction(guide.id)
      if (!result.success) {
        setError(result.error ?? "No se pudo eliminar la guía.")
        return
      }
      router.refresh()
    })
  }

  return (
    <div className="space-y-6 font-montserrat">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-gray-500">
          Para referencias que calzan distinto al resto de su marca. Si un producto está en una guía, su ficha y el bot de
          WhatsApp usan esa tabla en vez de la de la marca. Escribe las referencias con el código del producto (el de la
          dirección /productos/<b>código</b>); en Converse puedes escribirlas con o sin la C final.
        </p>
        <button
          type="button"
          onClick={openNew}
          className="rounded-lg bg-[#1C1C1C] px-4 py-2 text-sm font-bold uppercase text-white hover:bg-gray-800"
        >
          Nueva guía
        </button>
      </div>

      {error && !isOpen && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {isOpen && (
        <div className="space-y-4 rounded-xl border border-gray-200 bg-gray-50 p-4">
          <h2 className="font-bold text-[#1C1C1C]">{editingId ? "Editar guía" : "Nueva guía"}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="mb-1 block font-semibold">Nombre</span>
              <input
                className={inputClass}
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
                placeholder="Guía de tallas Converse One Star"
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-semibold">Marca (opcional)</span>
              <select className={inputClass} value={form.brandId} onChange={(e) => set("brandId", e.target.value)}>
                <option value="">Sin marca</option>
                {brands.map((brand) => (
                  <option key={brand.id} value={brand.id}>
                    {brand.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="text-sm">
            <span className="mb-1 block font-semibold">Imagen de la tabla</span>
            <div className="flex flex-wrap items-center gap-3">
              {form.imageUrl && (
                <div className="flex h-16 w-24 items-center justify-center overflow-hidden rounded border border-gray-200 bg-white p-1">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={form.imageUrl} alt="Tabla de tallas" className="max-h-full max-w-full object-contain" />
                </div>
              )}
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="rounded bg-[#1C1C1C] px-3 py-1.5 text-xs font-bold uppercase text-white hover:bg-gray-800"
              >
                Elegir de la biblioteca
              </button>
              <label className="cursor-pointer rounded border border-gray-300 px-3 py-1.5 text-xs font-bold uppercase text-gray-700 hover:bg-white">
                <span>{uploading ? "Subiendo…" : "Subir imagen"}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={uploading}
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) handleUpload(file)
                  }}
                />
              </label>
            </div>
          </div>

          <label className="block text-sm">
            <span className="mb-1 block font-semibold">Referencias</span>
            <textarea
              className={`${inputClass} min-h-20 font-mono`}
              value={form.references}
              onChange={(e) => set("references", e.target.value)}
              placeholder="A16123C, A20116C, A16660C"
            />
            <span className="mt-1 block text-xs text-gray-500">Separadas por coma, espacio o salto de línea.</span>
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-semibold">Tabla en texto para el bot (opcional)</span>
            <textarea
              className={`${inputClass} min-h-28 font-mono`}
              value={form.chartText}
              onChange={(e) => set("chartText", e.target.value)}
              placeholder={"US | COL | CM\n4 | 35 | 22.5\n4.5 | 35.5 | 23"}
            />
            <span className="mt-1 block text-xs text-gray-500">
              El bot no ve la imagen: si escribes aquí la tabla, la usa para convertir tallas de estas referencias.
            </span>
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-semibold">Nota para el cliente (opcional)</span>
            <input
              className={inputClass}
              value={form.note}
              onChange={(e) => set("note", e.target.value)}
              placeholder="Esta referencia calza medio número más grande."
            />
          </label>

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.isActive} onChange={(e) => set("isActive", e.target.checked)} />
            Activa
          </label>

          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

          <div className="flex gap-2">
            <button
              type="button"
              disabled={pending || uploading}
              onClick={handleSave}
              className="rounded-lg bg-[#E31C23] px-4 py-2 text-sm font-bold uppercase text-white hover:bg-red-700 disabled:opacity-60"
            >
              {pending ? "Guardando…" : "Guardar"}
            </button>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-bold uppercase text-gray-700 hover:bg-white"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {guides.length === 0 ? (
        <p className="text-sm text-gray-500">Todavía no hay guías por referencia. Todas las fichas usan la guía de su marca.</p>
      ) : (
        <ul className="space-y-3">
          {guides.map((guide) => (
            <li key={guide.id} className="flex flex-wrap gap-4 rounded-xl border border-gray-200 bg-white p-4">
              <div className="flex h-20 w-28 shrink-0 items-center justify-center overflow-hidden rounded border border-gray-200 bg-gray-50 p-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={guide.imageUrl} alt={guide.name} className="max-h-full max-w-full object-contain" />
              </div>
              <div className="min-w-0 flex-1 space-y-1 text-sm">
                <p className="font-bold text-[#1C1C1C]">
                  {guide.name}
                  {!guide.isActive && <span className="ml-2 rounded bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-500">Inactiva</span>}
                </p>
                <p className="text-gray-500">
                  {guide.brandName ?? "Sin marca"} · {guide.references.length} referencias ·{" "}
                  {guide.chartText ? "con tabla para el bot" : "sin tabla para el bot"}
                </p>
                <p className="break-words font-mono text-xs text-gray-600">{guide.references.join(", ")}</p>
                {guide.unmatchedReferences.length > 0 && (
                  <p className="text-xs font-semibold text-amber-700">
                    No están en el catálogo: {guide.unmatchedReferences.join(", ")}. Revisa que el código esté bien escrito.
                  </p>
                )}
              </div>
              <div className="flex items-start gap-2">
                <button
                  type="button"
                  onClick={() => openEdit(guide)}
                  className="rounded border border-gray-300 px-3 py-1.5 text-xs font-bold uppercase text-gray-700 hover:bg-gray-50"
                >
                  Editar
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => handleDelete(guide)}
                  className="rounded px-3 py-1.5 text-xs font-bold uppercase text-red-600 hover:bg-red-50"
                >
                  Eliminar
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <MediaLibraryModal
        isOpen={pickerOpen}
        onClose={() => setPickerOpen(false)}
        acceptedType="image"
        title="Seleccionar tabla de tallas"
        onSelect={(media) => {
          set("imageUrl", media.url)
          setPickerOpen(false)
        }}
      />
    </div>
  )
}
