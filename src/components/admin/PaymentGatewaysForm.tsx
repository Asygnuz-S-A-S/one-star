"use client"

import { useActionState } from "react"
import { updatePaymentGatewaysAction } from "@/server/actions/payment-gateways.actions"
import type { PaymentGatewayAdminItem } from "@/server/services/payment-gateways.service"

type FormState = { success: boolean; error?: string } | null

const DESCRIPTIONS: Record<PaymentGatewayAdminItem["key"], string> = {
  epayco: "Tarjeta crédito/débito, PSE y efectivo.",
  mercadopago: "Tarjeta o cuenta de Mercado Pago.",
  addi: "Compra a cuotas; solo aparece si el monto está en el rango de Addi.",
}

/**
 * Interruptores de pasarelas: lo que se apaga deja de ofrecerse en el checkout
 * (y Addi en la ficha y el carrito). Los pagos ya hechos no cambian.
 */
export default function PaymentGatewaysForm({ gateways }: { gateways: PaymentGatewayAdminItem[] }) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    async (_previous, formData) => updatePaymentGatewaysAction(formData),
    null,
  )

  return (
    <form action={formAction} className="bg-white rounded-xl border border-gray-200 p-6">
      <h2 className="font-['Barlow',sans-serif] text-lg font-bold text-[#1C1C1C] mb-1">Pasarelas de pago</h2>
      <p className="text-xs text-[#4A4A4A] mb-4">
        Enciende o apaga cada pasarela del checkout. Por ejemplo, deja solo Mercado Pago apagando las demás.
        Los pagos ya hechos no cambian. Siempre debe quedar al menos una encendida.
      </p>
      <div className="space-y-3">
        {gateways.map((gateway) => (
          <label
            key={gateway.key}
            className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-gray-200 px-4 py-3"
          >
            <span>
              <span className="block text-sm font-semibold text-[#1C1C1C]">{gateway.label}</span>
              <span className="block text-xs text-[#4A4A4A]">{DESCRIPTIONS[gateway.key]}</span>
              {!gateway.configured && (
                <span className="mt-1 block text-xs font-medium text-amber-700">
                  Sin credenciales en el servidor: aunque la enciendas no aparece en el checkout.
                </span>
              )}
            </span>
            <span className="relative inline-flex shrink-0 items-center">
              <input
                type="checkbox"
                name={gateway.key}
                defaultChecked={gateway.enabled}
                className="peer sr-only"
                aria-label={`${gateway.label} encendida`}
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
          {pending ? "Guardando…" : "Guardar pasarelas"}
        </button>
        {state?.success && <p className="text-xs font-medium text-green-700" role="status">Pasarelas guardadas.</p>}
        {state?.error && <p className="text-xs font-medium text-[#E31C23]" role="alert">{state.error}</p>}
      </div>
    </form>
  )
}
