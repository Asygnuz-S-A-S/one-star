import {
  DEFAULT_SHIPPING_METHOD_SWITCHES,
  DEFAULT_SHIPPING_RATES,
  type ShippingMethodSwitches,
  type ShippingRates,
} from "./shipping"

/**
 * Base de conocimiento de One Star para el chat de ventas de la web.
 * Fuente: respuestas de One Star del 20 oct 2026 (envíos, pagos, cambios, reclamos, tiendas y horario)
 * y la misma base que usa el asistente de WhatsApp. Los valores de envío salen de `shipping.ts`
 * para que el chat nunca diga algo distinto a lo que cobra el checkout.
 * Si One Star cambia una política, se actualiza aquí y en la base del asistente de WhatsApp.
 */

const cop = (value: number) => `$${value.toLocaleString("es-CO")}`

/**
 * Correo que One Star confirmó el 20 oct 2026; se usa mientras Configuración no tenga uno.
 * WhatsApp no tiene respaldo a propósito: el único WhatsApp de la tienda es el del agente,
 * cargado en Admin → Configuración. Los números de los locales no se ofrecen como WhatsApp.
 */
export const STORE_CONTACT_FALLBACK: StoreContact = { email: "contacto@tiendaonestar.com", whatsapp: null }

export type StoreContact = { email: string; whatsapp: string | null }

/** Pasarelas encendidas en el checkout (Admin → Configuración → Pasarelas de pago). */
export type StorePaymentMethods = { epayco: boolean; mercadopago: boolean; addi: boolean }

const ALL_PAYMENT_METHODS: StorePaymentMethods = { epayco: true, mercadopago: true, addi: true }

function paymentLines(payments: StorePaymentMethods): string {
  const lines: string[] = []
  const names = [
    payments.epayco ? "ePayco" : null,
    payments.mercadopago ? "Mercado Pago" : null,
    payments.addi ? "Addi" : null,
  ].filter((name): name is string => Boolean(name))
  lines.push(
    names.length > 0
      ? `- El pago se hace en el checkout de la tienda. Pasarelas disponibles: ${names.join(", ")}.`
      : "- El pago se hace en el checkout de la tienda; los medios disponibles se ven al pagar."
  )
  if (payments.epayco) {
    lines.push("- Con ePayco: tarjetas de crédito y débito, PSE, Efecty, Baloto y otros medios incluidos en ePayco.")
  }
  if (payments.mercadopago) {
    lines.push("- Con Mercado Pago: tarjeta o la cuenta de Mercado Pago del cliente.")
  }
  if (payments.addi) {
    lines.push("- Con Addi: compra a cuotas sin tarjeta de crédito, sujeta a aprobación de Addi y al monto de la compra.")
  }
  lines.push(
    "- Si preguntan por un medio que no está en esta lista (por ejemplo Nequi o Daviplata), no lo confirmes: los medios disponibles se ven en el checkout."
  )
  return lines.join("\n")
}

export function buildStoreKnowledge(
  rates: ShippingRates = DEFAULT_SHIPPING_RATES,
  delivery: { min: number; max: number } = { min: 3, max: 5 },
  contact: StoreContact = STORE_CONTACT_FALLBACK,
  payments: StorePaymentMethods = ALL_PAYMENT_METHODS,
  shippingMethods: ShippingMethodSwitches = DEFAULT_SHIPPING_METHOD_SWITCHES,
): string {
  const whatsapp = contact.whatsapp?.trim() || null
  const writeTo = whatsapp ? `al correo ${contact.email} o al WhatsApp ${whatsapp}` : `al correo ${contact.email}`
  return `ENVÍOS
- Transportadora: Envía es el aliado logístico de One Star.
- Cobertura: nacional en la mayoría de municipios de primera y segunda categoría. En municipios de tercera categoría en adelante, el costo y la cobertura pueden variar: el valor exacto se ve en el checkout con la dirección.
${shippingMethods.standard
    ? `- Envío estándar: ${cop(rates.standardCost)}. Es gratis en compras desde ${cop(rates.freeThreshold)}.`
    : "- Envío estándar: por ahora no está disponible. No lo ofrezcas ni prometas envío gratis."}
${shippingMethods.express
    ? `- Envío express: ${cop(rates.expressCost)}.`
    : "- Envío express: por ahora no está disponible. No lo ofrezcas."}
- Tiempo de entrega estimado: ${delivery.min} a ${delivery.max} días hábiles, contados desde la confirmación del pago. El costo y el tiempo exactos se muestran en el checkout antes de pagar.
- Las tarjetas de regalo son digitales y no tienen envío.

PAGOS
${paymentLines(payments)}
- Pago contra entrega: por ahora no. One Star está trabajando para ofrecerlo pronto.
- Se puede comprar como invitado, sin crear cuenta previa. Tras la confirmación del pago aprobado, el comprador recibe un correo para activar su cuenta y crear contraseña si lo desea.

CAMBIOS, DEVOLUCIONES Y GARANTÍA
- Cambios: 30 días calendario cuando el producto no es lo que el cliente buscaba o no es su talla. En productos en oferta, el plazo es de 10 días calendario.
- Cambios por talla: sujetos a disponibilidad de inventario y a que el producto no haya sido usado.
- Derecho de retracto (solo compras en línea): 5 días hábiles. Los costos de transporte del retracto los asume el cliente.
- Garantía legal por defectos de fabricación o de calidad, según el Estatuto del Consumidor. No cubre desgaste natural ni daños por uso indebido.
- Para un cambio, devolución, garantía o reclamo, el cliente escribe ${writeTo}, con su número de pedido.

SEGUIMIENTO DEL PEDIDO
- No tienes acceso a los pedidos: nunca inventes un estado ni una guía.
- El cliente consulta su pedido sin cuenta en /rastrear-pedido, con el número de pedido (8 letras y números, por ejemplo #O823F4TY) y el correo de la compra. Los dos vienen en el correo de confirmación.
- Si tiene cuenta, también lo ve en Mi cuenta → Mis pedidos, con la guía y el enlace de la transportadora.
- Si necesita ayuda con el envío, que escriba ${writeTo} con su número de pedido.

TIENDAS FÍSICAS
- Manizales, C.C. Fundadores, local 158: lunes a sábado de 10:00 a. m. a 8:00 p. m.; domingos y festivos de 11:00 a. m. a 8:00 p. m.
- Manizales, Pasaje Los Agustinos, local 5 (Outlet): lunes a sábado de 9:00 a. m. a 7:00 p. m.
- Pereira, C.C. Unicentro, local C-45: lunes a domingo de 10:00 a. m. a 8:00 p. m.
- El inventario de la tienda en línea no es el de cada tienda física: no afirmes que un producto está en una sede.
- Los teléfonos de las tiendas físicas están en /tiendas. Para atención por WhatsApp usa solo el WhatsApp de la tienda en línea${whatsapp ? ` (${whatsapp})` : ""}, nunca el de un local.

ATENCIÓN HUMANA
${whatsapp ? `- Una asesora atiende por WhatsApp (${whatsapp}) de lunes a sábado, de 9:00 a. m. a 7:00 p. m.` : `- Si el cliente quiere hablar con una persona, que escriba al correo ${contact.email}; responden de lunes a sábado, de 9:00 a. m. a 7:00 p. m.`}

TALLAS
- Las tallas del catálogo están en sistema US. Cada producto tiene su guía de tallas en la ficha ("Guía de tallas"). No conviertas tallas de memoria: si el cliente da talla colombiana, EU o cm, usa solo las tablas oficiales de tallas.`
}

/** Base con las tarifas de respaldo. El chat en vivo usa `buildStoreKnowledge` con Configuración. */
export const STORE_KNOWLEDGE = buildStoreKnowledge()
