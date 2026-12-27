"use client"

import { useActionState } from "react"
import { updateShippingMethodsAction } from "@/server/actions/shipping-methods.actions"
import type { ShippingMethodAdminItem } from "@/server/services/shipping-methods.service"

type FormState = { success: boolean; error?: string } | null

const DESCRIPTIONS: Record<ShippingMethodAdminItem["key"], string> = {
  standard: "Envío normal a domicilio, gratis desde el monto que pongas en Información de la tienda.",
  express: "Envío rápido a domicilio con tarifa fija. Apágalo mientras no haya convenio con la transportadora.",
}

/**
 * Interruptores de los envíos a domicilio: lo que se apaga deja de ofrecerse en el
 * checkout y no se aceptan pedidos nuevos con él. Los pedidos ya hechos no cambian.
 */
export default function ShippingMethodsForm({ methods }: { methods: ShippingMethodAdminItem[] }) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    async (_previous, formData) => updateShippingMethodsAction(formData),
    null,
  )

  return (
    <form action={formAction} className="bg-white rounded-xl border border-gray-200 p-6">
      <h2 className="font-['Barlow',sans-serif] text-lg font-bold text-[#1C1C1C] mb-1">Envíos</h2>
      <p className="text-xs text-[#4A4A4A] mb-4">
        Enciende o apaga cada envío a domicilio del checkout. Los pedidos ya hechos no cambian.
        Siempre debe quedar al menos uno encendido. Recoger en tienda se maneja en Tiendas.
      </p>
      <p className="text-xs text-[#4A4A4A] mb-4">
        Si apagas el estándar, la tienda deja de anunciar envío gratis. Revisa también los textos que escribiste
        a mano en la barra de anuncios, las preguntas frecuentes y los beneficios.
      </p>
      <div className="space-y-3">
        {methods.map((method) => (
          <label
            key={method.key}
            className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-gray-200 px-4 py-3"
          >
            <span>
              <span className="block text-sm font-semibold text-[#1C1C1C]">{method.label}</span>
              <span className="block text-xs text-[#4A4A4A]">{DESCRIPTIONS[method.key]}</span>
            </span>
            <span className="relative inline-flex shrink-0 items-center">
              <input
                type="checkbox"
                name={method.key}
                defaultChecked={method.enabled}
                className="peer sr-only"
                aria-label={`${method.label} encendido`}
              />
              <span
                aria-hidden="true"
                className="h-6 w-11 rounded-full bg-gray-300 transition-colors peer-checked:bg-[#1C1C1C] peer-focus-visible:ring-2 peer-focus-visible:ring-[#E31C23] peer-focus-visible:ring-offset-2"
              />
              <span
                aria-hidden="true"
                className="absolute left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5"
              />
            </span>
          </label>
        ))}
      </div>
      <div className="mt-4 flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-lg bg-[#1C1C1C] px-4 py-2 text-sm font-semibold text-white hover:bg-[#E31C23] disabled:opacity-60"
        >
          {pending ? "Guardando…" : "Guardar envíos"}
        </button>
        {state?.success && <p className="text-xs font-medium text-green-700" role="status">Envíos guardados.</p>}
        {state?.error && <p className="text-xs font-medium text-[#E31C23]" role="alert">{state.error}</p>}
      </div>
    </form>
  )
}
