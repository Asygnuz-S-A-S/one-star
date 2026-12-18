import "server-only"
import { EpaycoStatus, fetchEpaycoTransaction } from "./epayco.service"
import { fetchMercadoPagoOrder, mercadoPagoOrderToNotification } from "./mercadopago-payment.service"
import {
  changeOrderStatus,
  closeOrderWithoutPayment,
  getOrderById,
  sendOrderConfirmation,
  type OrderDTO,
} from "./order.service"
import {
  claimOrderPaymentReview,
  findOrdersByPaymentReference,
  releaseOrderStockReservation,
  updateOrderPaymentMethod,
  updateOrderPaymentReference,
  updateOrderPaymentStatusReason,
} from "../repositories/order.repository"
import { sendMetaPurchaseForOrder } from "./meta-conversions.service"
import { issueAndSendGiftCardsForOrder } from "./gift-card.service"
import { getUserByEmail } from "./user.service"
import { createGuestAccountInviteToken } from "./guest-order.service"
import {
  sendGuestAccountInvitationEmail,
  sendPaymentRejectedEmail,
  sendPaymentReviewAdminEmail,
} from "./email.service"

/** Tolerancia para comparar montos (centavos por redondeo de la pasarela) */
const AMOUNT_TOLERANCE = 0.01

/** Notificación de la pasarela ya normalizada (webhook o consulta por referencia). */
export interface PaymentNotification {
  orderId: string
  refPayco: string
  amount: string
  /** Código de ePayco: 1 aceptada, 2 rechazada, 3 pendiente, 4 fallida */
  codResponse: string
  /** Valor de `x_test_request` que reporta ePayco. */
  testRequest?: string
  /**
   * Pasarela que reporta el resultado. Al aprobarse, el pedido queda con esta
   * pasarela aunque el cliente hubiera empezado con otra (p. ej. abrió Addi,
   * se devolvió y pagó con ePayco).
   */
  paymentMethod?: PaymentProvider
  /**
   * Motivo que da la pasarela, tal cual (ePayco: «Fondos Insuficientes»; Mercado
   * Pago: `cc_rejected_insufficient_amount`; Addi: su estado). Se guarda en el
   * pedido para medir por qué se rechazan los pagos.
   */
  reason?: string
}

/** Largo máximo del motivo guardado: es texto de la pasarela, no del cliente. */
const MAX_REASON_LENGTH = 200

function reasonOf(notification: PaymentNotification): string | null {
  const reason = notification.reason?.replace(/\s+/g, " ").trim()
  return reason ? reason.slice(0, MAX_REASON_LENGTH) : null
}

async function recordPaymentStatusReason(orderId: string, notification: PaymentNotification): Promise<void> {
  const reason = reasonOf(notification)
  if (!reason) return
  try {
    await updateOrderPaymentStatusReason(orderId, reason)
  } catch (error) {
    // Medir no puede tumbar la notificación: el estado del pedido es lo que importa.
    console.error(`[payment] No se pudo guardar el motivo del pago del pedido ${orderId}:`, error)
  }
}

export type PaymentReviewReason = "late_approval" | "amount_mismatch"

/**
 * Marca el pedido para revisión y avisa al admin por correo una sola vez, aunque
 * la pasarela repita la notificación. Nunca lanza: el aviso no puede cambiar lo
 * que se le responde a la pasarela.
 */
async function flagOrderForPaymentReview(
  order: OrderDTO,
  reviewReason: PaymentReviewReason,
  notification: PaymentNotification,
): Promise<void> {
  try {
    const claimed = await claimOrderPaymentReview(order.id, reviewReason, reasonOf(notification))
    if (!claimed) return
    const paidAmount = Number.parseFloat(notification.amount)
    await sendPaymentReviewAdminEmail({
      orderId: order.id,
      reviewReason,
      paymentMethod: notification.paymentMethod ?? order.paymentMethod ?? null,
      paymentReference: notification.refPayco || null,
      orderTotal: order.total,
      paidAmount: Number.isFinite(paidAmount) ? paidAmount : null,
    })
  } catch (error) {
    console.error(`[payment] No se pudo avisar la revisión de pago del pedido ${order.id}:`, error)
  }
}

export type PaymentProvider = "epayco" | "addi" | "mercadopago"

export type PaymentOutcome =
  | "test_ignored"
  | "paid"
  | "already_paid"
  | "amount_mismatch"
  | "rejected"
  | "already_cancelled"
  | "ignored_rejection"
  | "late_approval"
  | "pending"
  | "order_not_found"
  /** El webhook no aplicó la notificación: ePayco o el historial la contradicen. */
  | "verification_failed"

export interface PaymentResult {
  outcome: PaymentOutcome
  order: OrderDTO | null
}

async function handleGuestAccountInvitation(order: OrderDTO): Promise<void> {
  // Solo se invita a compradores que ordenaron sin cuenta (userId === null)
  if (order.userId !== null || !order.customerEmail) return

  // Si el correo ya pertenece a una cuenta registrada:
  // "Si el correo ya pertenece a una cuenta, no vincules automáticamente el pedido: no filtres si el correo existe."
  const existingUser = await getUserByEmail(order.customerEmail)
  if (existingUser) {
    return
  }

  const token = await createGuestAccountInviteToken(order.customerEmail)
  const baseUrl = (process.env.BETTER_AUTH_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "")
  const inviteUrl = `${baseUrl}/crear-cuenta?token=${encodeURIComponent(token)}`

  await sendGuestAccountInvitationEmail({
    email: order.customerEmail,
    name: order.customerName ?? undefined,
    inviteUrl,
  })
}

/**
 * Efectos posteriores a un pago aprobado. Fire-and-forget: ni el correo ni el
 * evento de marketing deben hacer fallar la confirmación del pago.
 */
function runPostPaymentEffects(order: OrderDTO): void {
  sendOrderConfirmation(order).catch((error: unknown) => {
    console.error(`[payment] Correo de confirmación del pedido ${order.id} falló:`, error)
  })
  handleGuestAccountInvitation(order).catch((error: unknown) => {
    console.error(`[payment] Invitación a crear cuenta para pedido ${order.id} falló:`, error)
  })
  sendMetaPurchaseForOrder(order).catch((error: unknown) => {
    console.error(`[payment] Meta CAPI falló para pedido ${order.id}:`, error)
  })
  issueAndSendGiftCardsForOrder(order).catch((error: unknown) => {
    console.error(`[payment] Emisión de tarjeta(s) de regalo falló para pedido ${order.id}:`, error)
  })
}

/**
 * Aplica sobre el pedido el resultado que reporta la pasarela. Idempotente:
 * un pago aprobado nunca se degrada por un rechazo tardío y un pedido ya
 * pagado no vuelve a descontar stock ni a enviar correo.
 */
export async function applyPaymentNotification(
  notification: PaymentNotification
): Promise<PaymentResult> {
  const order = await getOrderById(notification.orderId)
  if (!order) return { outcome: "order_not_found", order: null }

  // Una tarjeta de pruebas no mueve dinero: con la tienda en vivo no puede
  // marcar el pedido como pagado, descontar stock ni emitir tarjetas de regalo.
  if (
    notification.testRequest?.toUpperCase() === "TRUE" &&
    process.env.NEXT_PUBLIC_EPAYCO_TEST !== "true"
  ) {
    console.error(
      `[payment] Transacción de pruebas (ref=${notification.refPayco}) ignorada para pedido ${order.id}`
    )
    return { outcome: "test_ignored", order }
  }

  // Referencia de la pasarela para conciliación (y para saber que la
  // pasarela sí llegó a procesar este pedido).
  if (notification.refPayco && order.paymentReference !== notification.refPayco) {
    await updateOrderPaymentReference(order.id, notification.refPayco)
  }

  switch (notification.codResponse) {
    case EpaycoStatus.ACCEPTED: {
      if (order.paymentStatus === "APPROVED" || order.status === "PAID") {
        return { outcome: "already_paid", order }
      }
      if (order.status === "CANCELLED") {
        // El pedido ya se cerró (rechazo previo, vencimiento o cancelación
        // manual) y su cupón se liberó: no se resucita solo. Queda la
        // referencia guardada para que el admin lo revise y, si el cobro es
        // real, lo marque como pagado a mano.
        console.error(
          `[payment] Pago aprobado (ref=${notification.refPayco}) para pedido ${order.id} ya CANCELLED — requiere revisión manual`
        )
        await flagOrderForPaymentReview(order, "late_approval", notification)
        return { outcome: "late_approval", order }
      }
      const paidAmount = Number.parseFloat(notification.amount)
      if (!Number.isFinite(paidAmount) || Math.abs(paidAmount - order.total) > AMOUNT_TOLERANCE) {
        console.error(
          `[payment] Monto no coincide para pedido ${order.id}: pagado=${notification.amount}, esperado=${order.total}`
        )
        // El pedido queda PENDING para revisión manual.
        await flagOrderForPaymentReview(order, "amount_mismatch", notification)
        return { outcome: "amount_mismatch", order }
      }
      if (notification.paymentMethod && order.paymentMethod !== notification.paymentMethod) {
        await updateOrderPaymentMethod(order.id, notification.paymentMethod)
      }
      await changeOrderStatus(order.id, "PAID")
      const paidOrder = (await getOrderById(order.id)) ?? order
      runPostPaymentEffects(paidOrder)
      return { outcome: "paid", order: paidOrder }
    }
    case EpaycoStatus.REJECTED:
    case EpaycoStatus.FAILED: {
      if (order.paymentStatus === "APPROVED" || order.status === "PAID") {
        console.error(
          `[payment] Rechazo recibido para pedido ${order.id} ya pagado (ref=${notification.refPayco}) — ignorado, revisar manualmente`
        )
        return { outcome: "ignored_rejection", order }
      }
      if (order.status === "CANCELLED") {
        return { outcome: "already_cancelled", order }
      }
      const reason = notification.codResponse === EpaycoStatus.REJECTED ? "REJECTED" : "FAILED"
      await recordPaymentStatusReason(order.id, notification)
      await closeOrderWithoutPayment(order.id, reason)
      if (order.customerEmail) {
        sendPaymentRejectedEmail({
          email: order.customerEmail,
          name: order.customerName ?? undefined,
          orderId: order.id,
        }).catch((error: unknown) => {
          console.error(`[payment] Correo de pago rechazado del pedido ${order.id} falló:`, error)
        })
      }
      return { outcome: "rejected", order: (await getOrderById(order.id)) ?? order }
    }
    case EpaycoStatus.EXPIRED:
    case EpaycoStatus.ABANDONED:
    case EpaycoStatus.CANCELLED:
      // Ese intento murió, pero el pedido sigue abierto: si se cerrara, un
      // reintento del cliente quedaría cobrado y en revisión manual.
      await recordPaymentStatusReason(order.id, notification)
      await releaseOrderStockReservation(order.id)
      return { outcome: "pending", order }
    default:
      // PENDING (3) u otro código: el pedido sigue esperando confirmación.
      return { outcome: "pending", order }
  }
}

// ---------------------------------------------------------------------------
// Webhook: verificación de lo que la firma NO cubre.
//
// La firma de ePayco es SHA256(cliente^llave^ref_payco^transacción^monto^moneda):
// NO cubre la factura (`x_id_invoice`), el estado (`x_cod_response`) ni la marca
// de pruebas (`x_test_request`). Con una notificación firmada de un pago
// RECHAZADO alguien podría cambiar el estado a 1, o la factura por otro pedido
// del mismo valor, y la firma seguiría pasando. Por eso, antes de marcar un
// pedido como pagado, se le pregunta a ePayco por esa referencia y se usan SUS
// datos. Si la consulta no responde (pasa en producción), se mantiene la firma y
// el monto, pero una referencia ya registrada no se acepta sobre otro pedido ni
// sobre un pedido cuyo pago con esa referencia ya quedó rechazado.
// ---------------------------------------------------------------------------

export type WebhookVerification =
  /** ePayco confirmó factura, estado y monto: se aplicaron sus datos. */
  | "verified"
  /** La consulta a ePayco no respondió: se aplicó la notificación firmada. */
  | "unverified"
  /** No hacía falta (la notificación no marca el pedido como pagado). */
  | "not_needed"
  /** ePayco o el historial contradicen la notificación: no se aplicó nada. */
  | "rejected"

export interface WebhookPaymentResult extends PaymentResult {
  verification: WebhookVerification
  /** Motivo corto cuando `verification` es `rejected` (sin datos sensibles). */
  reason?: string
}

/** Notificación firmada tal como llegó al webhook. */
export type WebhookPaymentNotification = PaymentNotification

function sameAmount(a: string, b: string): boolean {
  const left = Number.parseFloat(a)
  const right = Number.parseFloat(b)
  return Number.isFinite(left) && Number.isFinite(right) && Math.abs(left - right) <= AMOUNT_TOLERANCE
}

function rejectNotification(
  notification: WebhookPaymentNotification,
  reason: string,
): WebhookPaymentResult {
  console.warn(
    `[payment] Notificación del webhook NO aplicada (${reason}): pedido=${notification.orderId} ref=${notification.refPayco}`
  )
  return { outcome: "verification_failed", order: null, verification: "rejected", reason }
}

/**
 * Historial local de la referencia: una transacción pertenece a un solo pedido,
 * y una referencia que ya quedó rechazada o fallida no se puede volver pagada.
 * `null` = no hay nada que lo impida.
 */
async function checkReferenceHistory(
  notification: WebhookPaymentNotification,
  marksPaid: boolean,
): Promise<string | null> {
  if (!notification.refPayco) return null
  const registered = await findOrdersByPaymentReference(notification.refPayco)
  if (registered.some((order) => order.id !== notification.orderId)) {
    return "referencia de otro pedido"
  }
  if (
    marksPaid &&
    registered.some(
      (order) =>
        order.id === notification.orderId &&
        (order.paymentStatus === "REJECTED" || order.paymentStatus === "FAILED")
    )
  ) {
    return "referencia ya registrada como rechazada"
  }
  return null
}

/**
 * Aplica una notificación del webhook de ePayco (ya con la firma verificada).
 * Lo que marca el pedido como pagado se confirma antes con ePayco; el resto
 * sigue el camino de siempre, con el control de referencia de otro pedido.
 */
export async function applyWebhookPaymentNotification(
  notification: WebhookPaymentNotification
): Promise<WebhookPaymentResult> {
  const marksPaid = notification.codResponse === EpaycoStatus.ACCEPTED

  const historyProblem = await checkReferenceHistory(notification, marksPaid)
  if (historyProblem) return rejectNotification(notification, historyProblem)

  if (!marksPaid) {
    const result = await applyPaymentNotification({ ...notification, paymentMethod: "epayco" })
    return { ...result, verification: "not_needed" }
  }

  const transaction = notification.refPayco ? await fetchEpaycoTransaction(notification.refPayco) : null

  if (!transaction || !transaction.invoice) {
    // La consulta de ePayco falla seguido (responde "Error de datos o conexión"
    // aun con pagos aprobados reales). Se mantiene firma + monto + historial.
    console.warn(
      `[payment] Pago confirmado SIN verificación externa (la consulta a ePayco no respondió): pedido=${notification.orderId} ref=${notification.refPayco}`
    )
    const result = await applyPaymentNotification({ ...notification, paymentMethod: "epayco" })
    return { ...result, verification: "unverified" }
  }

  if (transaction.invoice !== notification.orderId) {
    return rejectNotification(notification, "ePayco reporta otra factura")
  }
  if (transaction.codResponse !== EpaycoStatus.ACCEPTED) {
    return rejectNotification(notification, "ePayco no reporta el pago como aprobado")
  }
  if (!sameAmount(transaction.amount, notification.amount)) {
    return rejectNotification(notification, "ePayco reporta otro monto")
  }

  // Se aplican los datos de ePayco, no los del cuerpo recibido. El monto contra
  // el pedido y la marca de pruebas se vuelven a revisar adentro.
  const result = await applyPaymentNotification({
    orderId: transaction.invoice,
    refPayco: transaction.refPayco || notification.refPayco,
    amount: transaction.amount,
    codResponse: transaction.codResponse,
    testRequest: transaction.testRequest,
    paymentMethod: "epayco",
    reason: transaction.responseReason || notification.reason,
  })
  return { ...result, verification: "verified" }
}

export type ReferencePaymentStatus = "approved" | "pending" | "rejected" | "unknown"

export interface ReferencePaymentResult {
  status: ReferencePaymentStatus
  order: { id: string; total: number } | null
}

function outcomeToStatus(outcome: PaymentOutcome): ReferencePaymentStatus {
  switch (outcome) {
    case "paid":
    case "already_paid":
    case "ignored_rejection":
      return "approved"
    case "rejected":
    case "already_cancelled":
    case "test_ignored":
      return "rejected"
    case "order_not_found":
      return "unknown"
    case "late_approval":
      // El cobro existe pero el pedido estaba cerrado: el cliente ve "en
      // proceso" mientras el admin lo revisa.
      return "pending"
    default:
      return "pending"
  }
}

/**
 * Confirma un pago a partir del `ref_payco` con el que ePayco redirige a la
 * página de respuesta. Consulta el resultado directamente a ePayco (no confía
 * en nada que venga del navegador) y lo aplica al pedido igual que el webhook,
 * así el cliente ve su pedido pagado aunque la confirmación server-to-server
 * todavía no haya llegado.
 */
export async function confirmPaymentByReference(
  refPayco: string,
  expectedOrderId?: string
): Promise<ReferencePaymentResult> {
  const transaction = await fetchEpaycoTransaction(refPayco)
  if (!transaction || !transaction.invoice) {
    return { status: "unknown", order: null }
  }
  if (expectedOrderId && transaction.invoice !== expectedOrderId) {
    console.error(
      `[payment] ref_payco ${refPayco} pertenece al pedido ${transaction.invoice}, no a ${expectedOrderId}`
    )
    return { status: "unknown", order: null }
  }

  const result = await applyPaymentNotification({
    orderId: transaction.invoice,
    refPayco: transaction.refPayco,
    amount: transaction.amount,
    codResponse: transaction.codResponse,
    testRequest: transaction.testRequest,
    paymentMethod: "epayco",
    reason: transaction.responseReason || undefined,
  })

  return {
    status: outcomeToStatus(result.outcome),
    order: result.order ? { id: result.order.id, total: result.order.total } : null,
  }
}

/**
 * Confirma un pago de Mercado Pago a partir del id de su order (lo trae el
 * webhook o el retorno a la tienda). La order se consulta directo a Mercado
 * Pago, que es la fuente de verdad, y se aplica al pedido igual que ePayco.
 * Con `expectedOrderId` (retorno del navegador) la order debe ser de ese pedido.
 */
export async function confirmMercadoPagoOrder(
  mpOrderId: string,
  expectedOrderId?: string
): Promise<ReferencePaymentResult> {
  const mpOrder = await fetchMercadoPagoOrder(mpOrderId)
  if (!mpOrder) return { status: "unknown", order: null }

  const notification = mercadoPagoOrderToNotification(mpOrder)
  if (!notification) {
    console.error(`[payment] Order de Mercado Pago ${mpOrder.id} sin referencia de pedido válida`)
    return { status: "unknown", order: null }
  }
  if (expectedOrderId && notification.orderId !== expectedOrderId) {
    console.error(
      `[payment] Order de Mercado Pago ${mpOrder.id} pertenece al pedido ${notification.orderId}, no a ${expectedOrderId}`
    )
    return { status: "unknown", order: null }
  }

  const result = await applyPaymentNotification(notification)
  return {
    status: outcomeToStatus(result.outcome),
    order: result.order ? { id: result.order.id, total: result.order.total } : null,
  }
}
