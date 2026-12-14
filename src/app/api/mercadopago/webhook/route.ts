import { NextResponse } from "next/server"
import {
  fetchMercadoPagoOrder,
  mercadoPagoOrderToNotification,
  verifyMercadoPagoSignature,
} from "@/server/services/mercadopago-payment.service"
import { applyPaymentNotification } from "@/server/services/payment.service"
import { mercadoPagoWebhookSchema } from "@/server/validators/mercadopago.validator"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

/**
 * POST /api/mercadopago/webhook
 * Mercado Pago avisa cambios de una order (evento "Order", `type=order`) con
 * el id en `data.id` y la firma en `x-signature`. La notificación no se cree:
 * se valida la firma y luego se consulta la order a Mercado Pago, que es la
 * fuente de verdad. applyPaymentNotification es idempotente, así que los
 * reintentos (cada 15 min mientras no respondamos 2xx) no duplican nada.
 */
export async function POST(request: Request) {
  const url = new URL(request.url)
  const queryId = url.searchParams.get("data.id") ?? url.searchParams.get("id")

  const signatureOk = verifyMercadoPagoSignature({
    xSignature: request.headers.get("x-signature"),
    xRequestId: request.headers.get("x-request-id"),
    dataId: queryId,
  })
  if (signatureOk === null) {
    console.error("[mercadopago/webhook] Firma secreta no configurada — notificación rechazada")
    return NextResponse.json({ error: "Mercado Pago not configured" }, { status: 503 })
  }
  if (!signatureOk) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 })
  }

  let body: { type?: unknown; data?: { id?: unknown } } = {}
  try {
    body = (await request.json()) as typeof body
  } catch {
    // Algunas notificaciones llegan sin cuerpo: basta con el query.
  }

  const parsed = mercadoPagoWebhookSchema.safeParse({
    type: url.searchParams.get("type") ?? (typeof body.type === "string" ? body.type : undefined),
    dataId: queryId ?? (typeof body.data?.id === "string" ? body.data.id : ""),
  })
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 })
  }
  if (parsed.data.type && parsed.data.type !== "order") {
    // Otros eventos (p. ej. pruebas del panel): se reciben y se ignoran.
    return NextResponse.json({ status: "ignored" })
  }

  const mpOrder = await fetchMercadoPagoOrder(parsed.data.dataId)
  if (!mpOrder) {
    // No se pudo confirmar: 502 para que Mercado Pago reintente.
    return NextResponse.json({ error: "Order lookup failed" }, { status: 502 })
  }

  const notification = mercadoPagoOrderToNotification(mpOrder)
  if (!notification) {
    console.error(`[mercadopago/webhook] Order ${mpOrder.id} sin referencia de pedido válida — ignorada`)
    return NextResponse.json({ status: "ignored" })
  }

  try {
    const result = await applyPaymentNotification(notification)
    if (result.outcome === "order_not_found") {
      console.error(`[mercadopago/webhook] Order ${mpOrder.id}: el pedido ${notification.orderId} no existe`)
    }
    return NextResponse.json({ status: "ok", outcome: result.outcome })
  } catch (error) {
    console.error("[mercadopago/webhook]", error)
    return NextResponse.json({ error: "Internal error" }, { status: 500 })
  }
}
