"use client"

import { useEffect, useState } from "react"
import { getMercadoPagoAvailabilityAction, startMercadoPagoPaymentAction } from "@/server/actions/mercadopago.actions"
import { trackFirstPartyEvent } from "@/lib/tracking/first-party"
import { scrubErrorDetail } from "@/lib/analytics/funnel-events"

interface MercadoPagoPayButtonProps {
  orderId: string
  guestToken?: string
}

const GENERIC_ERROR = "No pudimos conectar con Mercado Pago. Intenta de nuevo o usa otro medio de pago."

/** Pagar el pedido en Mercado Pago (Checkout Pro). Solo aparece si el servidor tiene credenciales. */
export default function MercadoPagoPayButton({ orderId, guestToken }: MercadoPagoPayButtonProps) {
  const [available, setAvailable] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    let cancelled = false
    getMercadoPagoAvailabilityAction()
      .then((value) => {
        if (!cancelled) setAvailable(value)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  if (!available) return null

  function reportError(detail: unknown) {
    trackFirstPartyEvent("payment_error", {
      orderId,
      provider: "mercadopago",
      reason: "mercadopago_start_failed",
      detail: scrubErrorDetail(detail),
    })
  }

  async function handleClick() {
    setError("")
    setLoading(true)
    try {
      const result = await startMercadoPagoPaymentAction({ orderId, guestToken })
      if (result.success) {
        trackFirstPartyEvent("payment_opened", { orderId, provider: "mercadopago" })
        window.location.assign(result.redirectUrl)
        return
      }
      reportError(result.error)
      setError(result.error)
    } catch (err) {
      reportError(err)
      setError(GENERIC_ERROR)
    }
    setLoading(false)
  }

  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={handleClick}
        disabled={loading}
        className="w-full rounded border border-[#1C1C1C] bg-white py-3 font-barlow text-sm font-bold uppercase tracking-widest text-[#1C1C1C] transition-colors hover:bg-[#1C1C1C] hover:text-white disabled:opacity-60"
      >
        {loading ? "Conectando con Mercado Pago..." : "Pagar con Mercado Pago"}
      </button>
      {error && (
        <p role="alert" className="mt-2 font-montserrat text-xs text-[#E31C23]">
          {error}
        </p>
      )}
    </div>
  )
}
