import { NextRequest, NextResponse } from "next/server"
import {
  extractCookieFromHeader,
  LEAD_COOKIE_NAME,
  verifyLeadCookieValue,
} from "@/lib/lead-cookie"
import {
  parseEpaycoNotificationBody,
  parseEpaycoWebhookPayload,
  verifyEpaycoSignature,
  type EpaycoWebhookPayload,
  type ParsedEpaycoNotification,
} from "@/server/services/epayco.service"
import { linkOrderToLead } from "@/server/services/lead.service"
import { applyWebhookPaymentNotification } from "@/server/services/payment.service"

/**
 * POST /api/epayco/webhook
 * ePayco envía una notificación server-to-server (confirmation_url) cada vez
 * que cambia el estado de un pago. La lógica de negocio vive en
 * payment.service; aquí solo se autentica y normaliza la petición.
 *
 * Formatos: formulario (checkout clásico), JSON con los mismos campos x_*
 * (checkout v2 / Davipay) y multipart. Si el cuerpo no trae campos, se leen de
 * la URL. GET con campos x_* en la URL se procesa igual que un POST.
 *
 * SEGURIDAD:
 * - Fail-closed: sin credenciales configuradas NO se procesa nada. Solo se
 *   permite operar sin firma en desarrollo con NEXT_PUBLIC_EPAYCO_TEST=true.
 * - La firma se verifica igual sin importar el formato del cuerpo. Como no
 *   cubre la factura, el estado ni la marca de pruebas, un pago aprobado se
 *   confirma con ePayco antes de marcar el pedido (payment.service); si
 *   ePayco o el historial de la referencia lo contradicen, responde 409.
 * - El monto reportado (x_amount) debe coincidir con el total del pedido
 *   antes de marcarlo como PAID (ver payment.service).
 * - El registro solo lleva el tipo de contenido, el formato y los NOMBRES de los
 *   campos (más la factura y la referencia, que no son datos personales). Nunca
 *   valores, firma, llaves ni datos del cliente.
 */
export async function POST(request: NextRequest) {
  try {
    const contentType = request.headers.get("content-type")
    const notification = await parseEpaycoNotificationBody({
      contentType,
      body: await request.text().catch(() => ""),
      query: request.nextUrl?.searchParams ?? new URL(request.url).searchParams,
    })
    return await handleNotification(request, notification, contentType, "POST")
  } catch (error) {
    console.error("[epayco/webhook]", error)
    return NextResponse.json({ error: "Internal error" }, { status: 500 })
  }
}

/** Datos seguros para el registro: sin valores, sin firma, sin datos del cliente. */
function describeNotification(
  notification: ParsedEpaycoNotification,
  contentType: string | null,
  method: string,
  payload?: EpaycoWebhookPayload,
) {
  return {
    metodo: method,
    contentType: (contentType ?? "(ninguno)").slice(0, 100),
    formato: notification.format,
    campos: notification.fieldNames,
    ...(payload
      ? {
          factura: payload.x_invoice || null,
          refPayco: payload.x_ref_payco || null,
          codRespuesta: payload.x_cod_response || null,
          firma: payload.x_signature ? `${payload.x_signature.length} caracteres` : "ausente",
        }
      : {}),
  }
}

async function handleNotification(
  request: NextRequest,
  notification: ParsedEpaycoNotification,
  contentType: string | null,
  method: "GET" | "POST",
) {
  const hasCredentials = Boolean(
    process.env.EPAYCO_CUSTOMER_ID && process.env.EPAYCO_PRIVATE_KEY
  )
  const isDevTestMode =
    process.env.NODE_ENV !== "production" &&
    process.env.NEXT_PUBLIC_EPAYCO_TEST === "true"

  if (!hasCredentials && !isDevTestMode) {
    console.error("[epayco/webhook] Credenciales de ePayco no configuradas — webhook rechazado")
    return NextResponse.json({ error: "Payment gateway not configured" }, { status: 503 })
  }

  const payload = parseEpaycoWebhookPayload(notification.fields)

  if (!payload.x_invoice) {
    console.error(
      "[epayco/webhook] Notificación sin factura (x_id_invoice): no se pudo leer",
      describeNotification(notification, contentType, method),
    )
    return NextResponse.json({ error: "Missing invoice" }, { status: 400 })
  }

  if (hasCredentials && !verifyEpaycoSignature(payload)) {
    console.error(
      "[epayco/webhook] Firma inválida: notificación rechazada",
      describeNotification(notification, contentType, method, payload),
    )
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 })
  }

  console.info(
    "[epayco/webhook] Notificación recibida",
    describeNotification(notification, contentType, method, payload),
  )

  // La firma no cubre factura, estado ni marca de pruebas: el servicio confirma
  // con ePayco antes de marcar pagado (ver applyWebhookPaymentNotification).
  const result = await applyWebhookPaymentNotification({
    orderId: payload.x_invoice,
    refPayco: payload.x_ref_payco,
    amount: payload.x_amount,
    codResponse: payload.x_cod_response,
    testRequest: payload.x_test_request,
    reason: payload.x_response_reason_text || undefined,
  })

  if (result.outcome === "order_not_found") {
    return NextResponse.json({ error: "Order not found" }, { status: 404 })
  }

  if (result.outcome === "verification_failed") {
    return NextResponse.json({ error: "Notification rejected" }, { status: 409 })
  }

  if (result.outcome === "paid" || result.outcome === "already_paid") {
    try {
      const rawCookie =
        request.cookies?.get?.(LEAD_COOKIE_NAME)?.value ??
        extractCookieFromHeader(request.headers.get("cookie"), LEAD_COOKIE_NAME)
      const cookieLeadId = verifyLeadCookieValue(rawCookie)

      const orderObj = (result.order ?? {}) as {
        id?: string
        leadId?: string | null
        customerPhone?: string | null
        shippingAddress?: unknown
      }
      const shippingPhone =
        typeof orderObj.shippingAddress === "object" &&
        orderObj.shippingAddress !== null &&
        "phone" in orderObj.shippingAddress
          ? String((orderObj.shippingAddress as Record<string, unknown>).phone)
          : null
      const orderPhone = orderObj.customerPhone || shippingPhone

      if (cookieLeadId || orderObj.leadId || orderPhone) {
        await linkOrderToLead(orderObj.id || payload.x_invoice, {
          leadId: orderObj.leadId ?? cookieLeadId,
          waPhone: orderPhone,
          advanceToStage: "COMPRO",
        })
      }
    } catch (leadError) {
      console.error("[epayco/webhook] Error al actualizar etapa COMPRO del lead:", leadError)
    }
  }

  // Siempre 200 en los demás casos para que ePayco no reintente: los
  // desenlaces que requieren revisión (monto distinto, rechazo tardío)
  // quedan registrados en el log del servicio.
  return NextResponse.json({ received: true, outcome: result.outcome })
}

/**
 * ePayco hace GET para verificar que el endpoint existe. Si además trae los
 * campos x_* en la URL (confirmación por GET), se procesa con la misma firma y
 * el mismo control de monto que un POST.
 */
export async function GET(request: NextRequest) {
  const query = request.nextUrl?.searchParams ?? new URL(request.url).searchParams
  const hasFields = [...query.keys()].some((key) => key.startsWith("x_"))
  if (!hasFields) {
    return NextResponse.json({ status: "ok" })
  }

  try {
    const notification = await parseEpaycoNotificationBody({ contentType: null, body: "", query })
    return await handleNotification(request, notification, null, "GET")
  } catch (error) {
    console.error("[epayco/webhook]", error)
    return NextResponse.json({ error: "Internal error" }, { status: 500 })
  }
}
