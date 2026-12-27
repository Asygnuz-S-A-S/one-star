"use client"

import { createContext, useContext, type ReactNode } from "react"
import { DEFAULT_GIFT_CARD_LIMITS } from "@/lib/gift-card"
import {
  DEFAULT_SHIPPING_METHOD_SWITCHES,
  DEFAULT_SHIPPING_RATES,
  getAdvertisedFreeThreshold,
  getQuotedHomeDelivery,
  type HomeDeliveryMethod,
  type ShippingMethodSwitches,
  type ShippingRates,
} from "@/lib/shipping"

interface StorefrontRates {
  shipping: ShippingRates
  shippingMethods: ShippingMethodSwitches
  giftCardValidityMonths: number
  deliveryMinDays: number
  deliveryMaxDays: number
  expressDeliveryMinDays: number
  expressDeliveryMaxDays: number
  pickupReadyMinDays: number | null
  pickupReadyMaxDays: number | null
}

const ShippingRatesContext = createContext<StorefrontRates>({
  shipping: DEFAULT_SHIPPING_RATES,
  shippingMethods: DEFAULT_SHIPPING_METHOD_SWITCHES,
  giftCardValidityMonths: DEFAULT_GIFT_CARD_LIMITS.validityMonths,
  deliveryMinDays: 3,
  deliveryMaxDays: 5,
  expressDeliveryMinDays: 1,
  expressDeliveryMaxDays: 2,
  pickupReadyMinDays: null,
  pickupReadyMaxDays: null,
})

export function ShippingRatesProvider({
  rates,
  shippingMethods = DEFAULT_SHIPPING_METHOD_SWITCHES,
  giftCardValidityMonths = DEFAULT_GIFT_CARD_LIMITS.validityMonths,
  deliveryMinDays = 3,
  deliveryMaxDays = 5,
  expressDeliveryMinDays = 1,
  expressDeliveryMaxDays = 2,
  pickupReadyMinDays = null,
  pickupReadyMaxDays = null,
  children,
}: {
  rates: ShippingRates
  shippingMethods?: ShippingMethodSwitches
  giftCardValidityMonths?: number
  deliveryMinDays?: number
  deliveryMaxDays?: number
  expressDeliveryMinDays?: number
  expressDeliveryMaxDays?: number
  pickupReadyMinDays?: number | null
  pickupReadyMaxDays?: number | null
  children: ReactNode
}) {
  return (
    <ShippingRatesContext.Provider value={{ shipping: rates, shippingMethods, giftCardValidityMonths, deliveryMinDays, deliveryMaxDays, expressDeliveryMinDays, expressDeliveryMaxDays, pickupReadyMinDays, pickupReadyMaxDays }}>
      {children}
    </ShippingRatesContext.Provider>
  )
}

export function useShippingRates(): ShippingRates {
  return useContext(ShippingRatesContext).shipping
}

/** Envíos a domicilio encendidos en Admin → Configuración → Envíos. */
export function useShippingMethods(): ShippingMethodSwitches {
  return useContext(ShippingRatesContext).shippingMethods
}

/**
 * Lo que la tienda promete antes del checkout (carrito, ficha): el envío que se cotiza,
 * el umbral de envío gratis (null si el estándar está apagado) y los días de entrega de ese envío.
 */
export function useHomeDelivery(): { method: HomeDeliveryMethod; freeThreshold: number | null; days: { min: number; max: number } } {
  const ctx = useContext(ShippingRatesContext)
  const method = getQuotedHomeDelivery(ctx.shippingMethods)
  return {
    method,
    freeThreshold: getAdvertisedFreeThreshold(ctx.shipping, ctx.shippingMethods),
    days: method === "express"
      ? { min: ctx.expressDeliveryMinDays, max: ctx.expressDeliveryMaxDays }
      : { min: ctx.deliveryMinDays, max: ctx.deliveryMaxDays },
  }
}

export function useGiftCardValidityMonths(): number {
  return useContext(ShippingRatesContext).giftCardValidityMonths
}

export function useDeliveryDays(): { min: number; max: number; expressMin: number; expressMax: number; pickupMin: number | null; pickupMax: number | null } {
  const rates = useContext(ShippingRatesContext)
  return {
    min: rates.deliveryMinDays,
    max: rates.deliveryMaxDays,
    expressMin: rates.expressDeliveryMinDays,
    expressMax: rates.expressDeliveryMaxDays,
    pickupMin: rates.pickupReadyMinDays,
    pickupMax: rates.pickupReadyMaxDays,
  }
}
