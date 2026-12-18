import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const mocks = vi.hoisted(() => ({
  sendPaymentRejectedEmail: vi.fn().mockResolvedValue({ success: true }),
  getOrderById: vi.fn(),
  changeOrderStatus: vi.fn(),
  closeOrderWithoutPayment: vi.fn(),
  sendOrderConfirmation: vi.fn(),
  updateOrderPaymentReference: vi.fn(),
  updateOrderPaymentMethod: vi.fn(),
  updateOrderPaymentStatusReason: vi.fn(),
  claimOrderPaymentReview: vi.fn(),
  sendPaymentReviewAdminEmail: vi.fn(),
  releaseOrderStockReservation: vi.fn(),
  findOrdersByPaymentReference: vi.fn(),
  sendMetaPurchaseForOrder: vi.fn(),
  fetchEpaycoTransaction: vi.fn(),
  fetchMercadoPagoOrder: vi.fn(),
  getUserByEmail: vi.fn(),
  createGuestAccountInviteToken: vi.fn(),
  sendGuestAccountInvitationEmail: vi.fn(),
}))

vi.mock("@/server/services/order.service", () => ({
  getOrderById: mocks.getOrderById,
  changeOrderStatus: mocks.changeOrderStatus,
  closeOrderWithoutPayment: mocks.closeOrderWithoutPayment,
  sendOrderConfirmation: mocks.sendOrderConfirmation,
}))
vi.mock("@/server/repositories/order.repository", () => ({
  updateOrderPaymentReference: mocks.updateOrderPaymentReference,
  updateOrderPaymentMethod: mocks.updateOrderPaymentMethod,
  updateOrderPaymentStatusReason: mocks.updateOrderPaymentStatusReason,
  claimOrderPaymentReview: mocks.claimOrderPaymentReview,
  releaseOrderStockReservation: mocks.releaseOrderStockReservation,
  findOrdersByPaymentReference: mocks.findOrdersByPaymentReference,
}))
vi.mock("@/server/services/meta-conversions.service", () => ({
  sendMetaPurchaseForOrder: mocks.sendMetaPurchaseForOrder,
}))
vi.mock("@/server/services/user.service", () => ({
  getUserByEmail: mocks.getUserByEmail,
}))
vi.mock("@/server/services/guest-order.service", () => ({
  createGuestAccountInviteToken: mocks.createGuestAccountInviteToken,
}))
vi.mock("@/server/services/email.service", () => ({
  sendGuestAccountInvitationEmail: mocks.sendGuestAccountInvitationEmail,
  sendPaymentRejectedEmail: mocks.sendPaymentRejectedEmail,
  sendPaymentReviewAdminEmail: mocks.sendPaymentReviewAdminEmail,
}))
vi.mock("@/server/services/epayco.service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/services/epayco.service")>()
  return { ...original, fetchEpaycoTransaction: mocks.fetchEpaycoTransaction }
})
vi.mock("@/server/services/mercadopago-payment.service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/services/mercadopago-payment.service")>()
  return { ...original, fetchMercadoPagoOrder: mocks.fetchMercadoPagoOrder }
})

import {
  applyPaymentNotification,
  applyWebhookPaymentNotification,
  confirmMercadoPagoOrder,
  confirmPaymentByReference,
} from "../payment.service"

const pendingOrder = {
  id: "order-1",
  status: "PENDING",
  paymentStatus: "PENDING",
  paymentReference: null,
  paidAt: null,
  total: 150000,
  customerEmail: "cliente@example.com",
  items: [],
}

const paidOrder = {
  ...pendingOrder,
  status: "PAID",
  paymentStatus: "APPROVED",
  paymentReference: "ref-1",
  paidAt: "2026-09-07T00:00:00.000Z",
}

const accepted = { orderId: "order-1", refPayco: "ref-1", amount: "150000.00", codResponse: "1" }

/** Deja resolver las promesas fire-and-forget encoladas por el servicio. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("applyPaymentNotification", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.sendOrderConfirmation.mockResolvedValue(undefined)
    mocks.sendMetaPurchaseForOrder.mockResolvedValue({ sent: true })
    mocks.updateOrderPaymentReference.mockResolvedValue({})
    mocks.changeOrderStatus.mockResolvedValue(undefined)
    mocks.closeOrderWithoutPayment.mockResolvedValue(true)
  })

  it("responde order_not_found sin tocar nada cuando el pedido no existe", async () => {
    mocks.getOrderById.mockResolvedValue(null)

    const result = await applyPaymentNotification(accepted)

    expect(result).toEqual({ outcome: "order_not_found", order: null })
    expect(mocks.updateOrderPaymentReference).not.toHaveBeenCalled()
  })

  it("ignora una transacción de pruebas si la tienda está en vivo", async () => {
    vi.stubEnv("NEXT_PUBLIC_EPAYCO_TEST", "false")
    mocks.getOrderById.mockResolvedValue(pendingOrder)

    const result = await applyPaymentNotification({ ...accepted, testRequest: "TRUE" })

    expect(result.outcome).toBe("test_ignored")
    expect(mocks.changeOrderStatus).not.toHaveBeenCalled()
    expect(mocks.updateOrderPaymentReference).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
  })

  it("acepta una transacción de pruebas si la tienda está en modo de pruebas", async () => {
    vi.stubEnv("NEXT_PUBLIC_EPAYCO_TEST", "true")
    mocks.getOrderById.mockResolvedValue(pendingOrder)

    const result = await applyPaymentNotification({ ...accepted, testRequest: "TRUE" })

    expect(result.outcome).not.toBe("test_ignored")
    vi.unstubAllEnvs()
  })

  it("guarda la referencia de ePayco cuando cambia", async () => {
    mocks.getOrderById.mockResolvedValueOnce(pendingOrder).mockResolvedValueOnce(paidOrder)

    await applyPaymentNotification(accepted)

    expect(mocks.updateOrderPaymentReference).toHaveBeenCalledWith("order-1", "ref-1")
  })

  it("no reescribe la referencia si ya es la misma", async () => {
    mocks.getOrderById.mockResolvedValue(paidOrder)

    await applyPaymentNotification(accepted)

    expect(mocks.updateOrderPaymentReference).not.toHaveBeenCalled()
  })

  it("pago aceptado: marca PAID, envía el correo y el Purchase a Meta", async () => {
    mocks.getOrderById.mockResolvedValueOnce(pendingOrder).mockResolvedValueOnce(paidOrder)

    const result = await applyPaymentNotification(accepted)
    await flush()

    expect(mocks.changeOrderStatus).toHaveBeenCalledWith("order-1", "PAID")
    expect(result.outcome).toBe("paid")
    expect(result.order).toEqual(paidOrder)
    expect(mocks.sendOrderConfirmation).toHaveBeenCalledWith(paidOrder)
    expect(mocks.sendMetaPurchaseForOrder).toHaveBeenCalledWith(paidOrder)
  })

  it("un fallo del correo o de Meta no rompe la confirmación", async () => {
    mocks.getOrderById.mockResolvedValueOnce(pendingOrder).mockResolvedValueOnce(paidOrder)
    mocks.sendOrderConfirmation.mockRejectedValue(new Error("resend caído"))
    mocks.sendMetaPurchaseForOrder.mockRejectedValue(new Error("meta caído"))
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    const result = await applyPaymentNotification(accepted)
    await flush()

    expect(result.outcome).toBe("paid")
    expect(errorSpy).toHaveBeenCalledTimes(2)
    errorSpy.mockRestore()
  })

  it("pago aceptado sobre un pedido ya pagado es idempotente", async () => {
    mocks.getOrderById.mockResolvedValue(paidOrder)

    const result = await applyPaymentNotification(accepted)
    await flush()

    expect(result.outcome).toBe("already_paid")
    expect(mocks.changeOrderStatus).not.toHaveBeenCalled()
    expect(mocks.sendOrderConfirmation).not.toHaveBeenCalled()
  })

  it("tolera diferencias de centavos en el monto", async () => {
    mocks.getOrderById.mockResolvedValueOnce(pendingOrder).mockResolvedValueOnce(paidOrder)

    const result = await applyPaymentNotification({ ...accepted, amount: "150000.005" })

    expect(result.outcome).toBe("paid")
  })

  it("monto distinto: deja el pedido PENDING para revisión manual", async () => {
    mocks.getOrderById.mockResolvedValue(pendingOrder)
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    const result = await applyPaymentNotification({ ...accepted, amount: "1000" })

    expect(result.outcome).toBe("amount_mismatch")
    expect(mocks.changeOrderStatus).not.toHaveBeenCalled()
    expect(mocks.sendOrderConfirmation).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it("monto no numérico también se trata como discrepancia", async () => {
    mocks.getOrderById.mockResolvedValue(pendingOrder)
    vi.spyOn(console, "error").mockImplementation(() => {})

    const result = await applyPaymentNotification({ ...accepted, amount: "abc" })

    expect(result.outcome).toBe("amount_mismatch")
  })

  it("rechazo (2): cierra el pedido como REJECTED", async () => {
    const rejected = { ...pendingOrder, status: "CANCELLED", paymentStatus: "REJECTED" }
    mocks.getOrderById.mockResolvedValueOnce(pendingOrder).mockResolvedValueOnce(rejected)

    const result = await applyPaymentNotification({ ...accepted, codResponse: "2" })

    expect(mocks.closeOrderWithoutPayment).toHaveBeenCalledWith("order-1", "REJECTED")
    expect(result.outcome).toBe("rejected")
    expect(result.order).toEqual(rejected)
  })

  it("rechazo: avisa al cliente que no se hizo el cobro", async () => {
    mocks.getOrderById.mockResolvedValue(pendingOrder)

    await applyPaymentNotification({ ...accepted, codResponse: "2" })

    expect(mocks.sendPaymentRejectedEmail).toHaveBeenCalledWith(
      expect.objectContaining({ email: pendingOrder.customerEmail, orderId: "order-1" })
    )
  })

  it("un rechazo repetido sobre un pedido ya cerrado no reenvía el aviso", async () => {
    mocks.getOrderById.mockResolvedValue({ ...pendingOrder, status: "CANCELLED", paymentStatus: "REJECTED" })

    await applyPaymentNotification({ ...accepted, codResponse: "2" })

    expect(mocks.sendPaymentRejectedEmail).not.toHaveBeenCalled()
  })

  it("fallo (4): cierra el pedido como FAILED", async () => {
    mocks.getOrderById.mockResolvedValue(pendingOrder)

    await applyPaymentNotification({ ...accepted, codResponse: "4" })

    expect(mocks.closeOrderWithoutPayment).toHaveBeenCalledWith("order-1", "FAILED")
  })

  it("un rechazo tardío nunca cancela un pedido ya pagado", async () => {
    mocks.getOrderById.mockResolvedValue(paidOrder)
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    const result = await applyPaymentNotification({ ...accepted, codResponse: "2" })

    expect(result.outcome).toBe("ignored_rejection")
    expect(mocks.closeOrderWithoutPayment).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it("un rechazo repetido sobre un pedido ya cancelado no reprocesa", async () => {
    mocks.getOrderById.mockResolvedValue({ ...pendingOrder, status: "CANCELLED", paymentStatus: "REJECTED" })

    const result = await applyPaymentNotification({ ...accepted, codResponse: "2" })

    expect(result.outcome).toBe("already_cancelled")
    expect(mocks.closeOrderWithoutPayment).not.toHaveBeenCalled()
  })

  it.each(["9", "10", "11"])("intento muerto (%s): libera la reserva y deja el pedido abierto", async (codResponse) => {
    mocks.getOrderById.mockResolvedValue(pendingOrder)

    const result = await applyPaymentNotification({ ...accepted, codResponse })

    expect(result.outcome).toBe("pending")
    expect(mocks.releaseOrderStockReservation).toHaveBeenCalledWith("order-1")
    expect(mocks.closeOrderWithoutPayment).not.toHaveBeenCalled()
  })

  it("pendiente (3): no cambia el pedido", async () => {
    mocks.getOrderById.mockResolvedValue(pendingOrder)

    const result = await applyPaymentNotification({ ...accepted, codResponse: "3" })

    expect(result.outcome).toBe("pending")
    expect(mocks.changeOrderStatus).not.toHaveBeenCalled()
    expect(mocks.closeOrderWithoutPayment).not.toHaveBeenCalled()
  })
})

describe("confirmPaymentByReference", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.sendOrderConfirmation.mockResolvedValue(undefined)
    mocks.sendMetaPurchaseForOrder.mockResolvedValue({ sent: true })
    mocks.updateOrderPaymentReference.mockResolvedValue({})
    mocks.changeOrderStatus.mockResolvedValue(undefined)
  })

  const transaction = {
    refPayco: "ref-1",
    transactionId: "tx-1",
    invoice: "order-1",
    amount: "150000",
    currencyCode: "COP",
    codResponse: "1",
    transactionState: "Aceptada",
  }

  it("consulta a ePayco y aplica el resultado al pedido", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue(transaction)
    mocks.getOrderById.mockResolvedValueOnce(pendingOrder).mockResolvedValueOnce(paidOrder)

    const result = await confirmPaymentByReference("ref-1")

    expect(mocks.fetchEpaycoTransaction).toHaveBeenCalledWith("ref-1")
    expect(mocks.changeOrderStatus).toHaveBeenCalledWith("order-1", "PAID")
    expect(result).toEqual({ status: "approved", order: { id: "order-1", total: 150000 } })
  })

  it("devuelve unknown si ePayco no responde", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue(null)

    const result = await confirmPaymentByReference("ref-1")

    expect(result).toEqual({ status: "unknown", order: null })
    expect(mocks.getOrderById).not.toHaveBeenCalled()
  })

  it("rechaza una referencia que pertenece a otro pedido", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue(transaction)
    vi.spyOn(console, "error").mockImplementation(() => {})

    const result = await confirmPaymentByReference("ref-1", "order-OTRO")

    expect(result.status).toBe("unknown")
    expect(mocks.getOrderById).not.toHaveBeenCalled()
  })

  it("mapea un rechazo a rejected", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue({ ...transaction, codResponse: "2" })
    mocks.getOrderById.mockResolvedValue(pendingOrder)
    mocks.closeOrderWithoutPayment.mockResolvedValue(true)

    const result = await confirmPaymentByReference("ref-1", "order-1")

    expect(result.status).toBe("rejected")
  })

  it("mapea pendiente y discrepancia de monto a pending", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue({ ...transaction, codResponse: "3" })
    mocks.getOrderById.mockResolvedValue(pendingOrder)

    expect((await confirmPaymentByReference("ref-1")).status).toBe("pending")

    mocks.fetchEpaycoTransaction.mockResolvedValue({ ...transaction, amount: "1" })
    vi.spyOn(console, "error").mockImplementation(() => {})
    expect((await confirmPaymentByReference("ref-1")).status).toBe("pending")
  })
})

describe("applyPaymentNotification — aprobación tardía", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.updateOrderPaymentReference.mockResolvedValue({})
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  it("no resucita un pedido ya cancelado: lo deja para revisión manual", async () => {
    mocks.getOrderById.mockResolvedValue({ ...pendingOrder, status: "CANCELLED", paymentStatus: "EXPIRED" })

    const result = await applyPaymentNotification(accepted)

    expect(result.outcome).toBe("late_approval")
    expect(mocks.changeOrderStatus).not.toHaveBeenCalled()
    expect(mocks.sendOrderConfirmation).not.toHaveBeenCalled()
    // La referencia sí se guarda para que el admin pueda conciliar el cobro.
    expect(mocks.updateOrderPaymentReference).toHaveBeenCalledWith("order-1", "ref-1")
  })

  it("el cliente ve la aprobación tardía como pago en proceso", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue({
      refPayco: "ref-1",
      transactionId: "tx-1",
      invoice: "order-1",
      amount: "150000",
      currencyCode: "COP",
      codResponse: "1",
      transactionState: "Aceptada",
    })
    mocks.getOrderById.mockResolvedValue({ ...pendingOrder, status: "CANCELLED", paymentStatus: "EXPIRED" })

    expect((await confirmPaymentByReference("ref-1")).status).toBe("pending")
  })
})

describe("handleGuestAccountInvitation — post-payment effects", () => {
  const guestPendingOrder = {
    ...pendingOrder,
    id: "guest-order-1",
    userId: null,
    customerName: "Carlos Gómez",
    customerEmail: "carlos.guest@example.com",
  }

  const guestPaidOrder = {
    ...guestPendingOrder,
    status: "PAID",
    paymentStatus: "APPROVED",
    paymentReference: "ref-guest-1",
    paidAt: "2026-10-27T00:00:00.000Z",
  }

  const guestAccepted = {
    orderId: "guest-order-1",
    refPayco: "ref-guest-1",
    amount: "150000.00",
    codResponse: "1",
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.sendOrderConfirmation.mockResolvedValue(undefined)
    mocks.sendMetaPurchaseForOrder.mockResolvedValue({ sent: true })
    mocks.updateOrderPaymentReference.mockResolvedValue({})
    mocks.changeOrderStatus.mockResolvedValue(undefined)
    mocks.getUserByEmail.mockResolvedValue(null)
    mocks.createGuestAccountInviteToken.mockResolvedValue("guest-invite-token-abc")
    mocks.sendGuestAccountInvitationEmail.mockResolvedValue({ success: true })
  })

  it("envía invitación por correo al invitado cuando el pago es aprobado", async () => {
    mocks.getOrderById
      .mockResolvedValueOnce(guestPendingOrder)
      .mockResolvedValueOnce(guestPaidOrder)

    const result = await applyPaymentNotification(guestAccepted)
    await flush()

    expect(result.outcome).toBe("paid")
    expect(mocks.getUserByEmail).toHaveBeenCalledWith("carlos.guest@example.com")
    expect(mocks.createGuestAccountInviteToken).toHaveBeenCalledWith("carlos.guest@example.com")
    expect(mocks.sendGuestAccountInvitationEmail).toHaveBeenCalledWith({
      email: "carlos.guest@example.com",
      name: "Carlos Gómez",
      inviteUrl: expect.stringContaining("/crear-cuenta?token=guest-invite-token-abc"),
    })
  })

  it("NO envía invitación si el correo del invitado ya pertenece a una cuenta registrada", async () => {
    mocks.getOrderById
      .mockResolvedValueOnce(guestPendingOrder)
      .mockResolvedValueOnce(guestPaidOrder)
    mocks.getUserByEmail.mockResolvedValue({
      id: "existing-user-1",
      email: "carlos.guest@example.com",
    })

    const result = await applyPaymentNotification(guestAccepted)
    await flush()

    expect(result.outcome).toBe("paid")
    expect(mocks.getUserByEmail).toHaveBeenCalledWith("carlos.guest@example.com")
    expect(mocks.createGuestAccountInviteToken).not.toHaveBeenCalled()
    expect(mocks.sendGuestAccountInvitationEmail).not.toHaveBeenCalled()
  })

  it("NO envía invitación si el pedido pertenece a un usuario con sesión (userId !== null)", async () => {
    const userOrder = {
      ...paidOrder,
      userId: "user-registered-1",
      customerEmail: "registrado@example.com",
    }
    mocks.getOrderById
      .mockResolvedValueOnce({ ...userOrder, status: "PENDING", paymentStatus: "PENDING" })
      .mockResolvedValueOnce(userOrder)

    await applyPaymentNotification({ ...accepted, orderId: "order-1" })
    await flush()

    expect(mocks.createGuestAccountInviteToken).not.toHaveBeenCalled()
    expect(mocks.sendGuestAccountInvitationEmail).not.toHaveBeenCalled()
  })

  it("NO envía invitación si el pago es rechazado", async () => {
    mocks.getOrderById.mockResolvedValue(guestPendingOrder)
    mocks.closeOrderWithoutPayment.mockResolvedValue(true)

    await applyPaymentNotification({ ...guestAccepted, codResponse: "2" })
    await flush()

    expect(mocks.createGuestAccountInviteToken).not.toHaveBeenCalled()
    expect(mocks.sendGuestAccountInvitationEmail).not.toHaveBeenCalled()
  })
})

describe("applyWebhookPaymentNotification — lo que la firma no cubre", () => {
  const epaycoApproved = {
    refPayco: "ref-1",
    transactionId: "tx-1",
    invoice: "order-1",
    amount: "150000.00",
    currencyCode: "COP",
    codResponse: "1",
    transactionState: "Aceptada",
    testRequest: "FALSE",
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv("NEXT_PUBLIC_EPAYCO_TEST", "false")
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.sendOrderConfirmation.mockResolvedValue(undefined)
    mocks.sendMetaPurchaseForOrder.mockResolvedValue({ sent: true })
    mocks.updateOrderPaymentReference.mockResolvedValue({})
    mocks.changeOrderStatus.mockResolvedValue(undefined)
    mocks.closeOrderWithoutPayment.mockResolvedValue(true)
    mocks.findOrdersByPaymentReference.mockResolvedValue([])
    mocks.getUserByEmail.mockResolvedValue(null)
    mocks.createGuestAccountInviteToken.mockResolvedValue("token")
    mocks.sendGuestAccountInvitationEmail.mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("aprobado legítimo: ePayco lo confirma y se paga con los datos de ePayco", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue(epaycoApproved)
    mocks.getOrderById.mockResolvedValueOnce(pendingOrder).mockResolvedValueOnce(paidOrder)

    const result = await applyWebhookPaymentNotification({ ...accepted, testRequest: "FALSE" })

    expect(mocks.fetchEpaycoTransaction).toHaveBeenCalledWith("ref-1")
    expect(result).toMatchObject({ outcome: "paid", verification: "verified" })
    expect(mocks.changeOrderStatus).toHaveBeenCalledWith("order-1", "PAID")
  })

  it("ePayco reporta otra factura: no se paga ningún pedido", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue({ ...epaycoApproved, invoice: "order-otro" })

    const result = await applyWebhookPaymentNotification(accepted)

    expect(result).toMatchObject({ outcome: "verification_failed", verification: "rejected" })
    expect(mocks.getOrderById).not.toHaveBeenCalled()
    expect(mocks.changeOrderStatus).not.toHaveBeenCalled()
    expect(mocks.updateOrderPaymentReference).not.toHaveBeenCalled()
  })

  it("ePayco reporta el pago como rechazado aunque el cuerpo diga aprobado: no se paga", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue({ ...epaycoApproved, codResponse: "2" })

    const result = await applyWebhookPaymentNotification(accepted)

    expect(result).toMatchObject({ outcome: "verification_failed", verification: "rejected" })
    expect(mocks.changeOrderStatus).not.toHaveBeenCalled()
    expect(mocks.closeOrderWithoutPayment).not.toHaveBeenCalled()
  })

  it("ePayco reporta otro monto: no se paga", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue({ ...epaycoApproved, amount: "1000.00" })

    const result = await applyWebhookPaymentNotification(accepted)

    expect(result.outcome).toBe("verification_failed")
    expect(mocks.changeOrderStatus).not.toHaveBeenCalled()
  })

  it("consulta caída y la referencia ya quedó rechazada en ese pedido: no se paga", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue(null)
    mocks.findOrdersByPaymentReference.mockResolvedValue([
      { id: "order-1", status: "CANCELLED", paymentStatus: "REJECTED" },
    ])

    const result = await applyWebhookPaymentNotification(accepted)

    expect(result).toMatchObject({ outcome: "verification_failed", reason: "referencia ya registrada como rechazada" })
    expect(mocks.changeOrderStatus).not.toHaveBeenCalled()
  })

  it("la referencia ya pertenece a otro pedido: no se acepta sobre este (ni se consulta)", async () => {
    mocks.findOrdersByPaymentReference.mockResolvedValue([
      { id: "order-original", status: "CANCELLED", paymentStatus: "REJECTED" },
    ])

    const result = await applyWebhookPaymentNotification(accepted)

    expect(result).toMatchObject({ outcome: "verification_failed", reason: "referencia de otro pedido" })
    expect(mocks.fetchEpaycoTransaction).not.toHaveBeenCalled()
    expect(mocks.changeOrderStatus).not.toHaveBeenCalled()
  })

  it("consulta caída y sin historial: se mantiene firma + monto y se paga (sin verificación externa)", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue(null)
    mocks.getOrderById.mockResolvedValueOnce(pendingOrder).mockResolvedValueOnce(paidOrder)
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})

    const result = await applyWebhookPaymentNotification(accepted)

    expect(result).toMatchObject({ outcome: "paid", verification: "unverified" })
    expect(mocks.changeOrderStatus).toHaveBeenCalledWith("order-1", "PAID")
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("SIN verificación externa"))
  })

  it("consulta caída: el monto se sigue exigiendo", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue(null)
    mocks.getOrderById.mockResolvedValue(pendingOrder)

    const result = await applyWebhookPaymentNotification({ ...accepted, amount: "1.00" })

    expect(result.outcome).toBe("amount_mismatch")
    expect(mocks.changeOrderStatus).not.toHaveBeenCalled()
  })

  it("transacción de pruebas con la tienda en vivo: no se paga (dato del cuerpo)", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue({ ...epaycoApproved, testRequest: "TRUE" })
    mocks.getOrderById.mockResolvedValue(pendingOrder)

    const result = await applyWebhookPaymentNotification({ ...accepted, testRequest: "TRUE" })

    expect(result.outcome).toBe("test_ignored")
    expect(mocks.changeOrderStatus).not.toHaveBeenCalled()
  })

  it("transacción de pruebas aunque el cuerpo lo oculte: manda lo que diga ePayco", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue({ ...epaycoApproved, testRequest: "TRUE" })
    mocks.getOrderById.mockResolvedValue(pendingOrder)

    const result = await applyWebhookPaymentNotification({ ...accepted, testRequest: "FALSE" })

    expect(result.outcome).toBe("test_ignored")
    expect(mocks.changeOrderStatus).not.toHaveBeenCalled()
  })

  it("transacción de pruebas con la consulta caída: tampoco se paga", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue(null)
    mocks.getOrderById.mockResolvedValue(pendingOrder)

    const result = await applyWebhookPaymentNotification({ ...accepted, testRequest: "TRUE" })

    expect(result.outcome).toBe("test_ignored")
    expect(mocks.changeOrderStatus).not.toHaveBeenCalled()
  })

  it("un rechazo no necesita consulta externa y cierra el pedido como siempre", async () => {
    mocks.getOrderById.mockResolvedValue(pendingOrder)

    const result = await applyWebhookPaymentNotification({ ...accepted, codResponse: "2" })

    expect(result).toMatchObject({ outcome: "rejected", verification: "not_needed" })
    expect(mocks.fetchEpaycoTransaction).not.toHaveBeenCalled()
    expect(mocks.closeOrderWithoutPayment).toHaveBeenCalledWith("order-1", "REJECTED")
  })

  it("un rechazo con la referencia de otro pedido no cierra este pedido", async () => {
    mocks.findOrdersByPaymentReference.mockResolvedValue([
      { id: "order-original", status: "PENDING", paymentStatus: "PENDING" },
    ])

    const result = await applyWebhookPaymentNotification({ ...accepted, codResponse: "2" })

    expect(result.outcome).toBe("verification_failed")
    expect(mocks.closeOrderWithoutPayment).not.toHaveBeenCalled()
  })
})

describe("confirmMercadoPagoOrder", () => {
  const mpOrder = {
    id: "ORD01ABC",
    status: "processed",
    statusDetail: "accredited",
    externalReference: "order-1",
    totalAmount: "150000.00",
    totalPaidAmount: "150000.00",
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.findOrdersByPaymentReference.mockResolvedValue([])
  })

  it("consulta la order a Mercado Pago y marca el pedido como pagado", async () => {
    mocks.fetchMercadoPagoOrder.mockResolvedValue(mpOrder)
    mocks.getOrderById.mockResolvedValueOnce(pendingOrder).mockResolvedValue(paidOrder)
    const result = await confirmMercadoPagoOrder("ORD01ABC", "order-1")
    expect(result.status).toBe("approved")
    expect(mocks.changeOrderStatus).toHaveBeenCalledWith("order-1", "PAID")
    expect(mocks.updateOrderPaymentReference).toHaveBeenCalledWith("order-1", "ORD01ABC")
  })

  it("una order de otro pedido no se aplica", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.fetchMercadoPagoOrder.mockResolvedValue({ ...mpOrder, externalReference: "order-2" })
    expect(await confirmMercadoPagoOrder("ORD01ABC", "order-1")).toEqual({ status: "unknown", order: null })
    expect(mocks.getOrderById).not.toHaveBeenCalled()
  })

  it("si Mercado Pago no responde o la order no trae referencia, queda desconocido", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.fetchMercadoPagoOrder.mockResolvedValueOnce(null)
    expect(await confirmMercadoPagoOrder("ORD01ABC")).toEqual({ status: "unknown", order: null })
    mocks.fetchMercadoPagoOrder.mockResolvedValueOnce({ ...mpOrder, externalReference: "" })
    expect(await confirmMercadoPagoOrder("ORD01ABC")).toEqual({ status: "unknown", order: null })
  })

  it("una order rechazada cierra el pedido", async () => {
    mocks.fetchMercadoPagoOrder.mockResolvedValue({ ...mpOrder, status: "failed", totalPaidAmount: "0" })
    mocks.getOrderById.mockResolvedValue(pendingOrder)
    const result = await confirmMercadoPagoOrder("ORD01ABC", "order-1")
    expect(result.status).toBe("rejected")
    expect(mocks.closeOrderWithoutPayment).toHaveBeenCalledWith("order-1", "REJECTED")
  })
})

describe("pasarela con la que se pagó", () => {
  const epaycoApproved = {
    refPayco: "ref-1",
    transactionId: "tx-1",
    invoice: "order-1",
    amount: "150000.00",
    currencyCode: "COP",
    codResponse: "1",
    transactionState: "Aceptada",
    testRequest: "FALSE",
  }
  const startedWithAddi = { ...pendingOrder, paymentMethod: "addi" }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv("NEXT_PUBLIC_EPAYCO_TEST", "false")
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.sendOrderConfirmation.mockResolvedValue(undefined)
    mocks.sendMetaPurchaseForOrder.mockResolvedValue({ sent: true })
    mocks.updateOrderPaymentReference.mockResolvedValue({})
    mocks.updateOrderPaymentMethod.mockResolvedValue({})
    mocks.changeOrderStatus.mockResolvedValue(undefined)
    mocks.closeOrderWithoutPayment.mockResolvedValue(true)
    mocks.findOrdersByPaymentReference.mockResolvedValue([])
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("empezó con Addi y pagó con ePayco (webhook): el pedido queda como ePayco", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue(epaycoApproved)
    mocks.getOrderById.mockResolvedValueOnce(startedWithAddi).mockResolvedValueOnce(paidOrder)

    const result = await applyWebhookPaymentNotification({ ...accepted, testRequest: "FALSE" })

    expect(result.outcome).toBe("paid")
    expect(mocks.updateOrderPaymentMethod).toHaveBeenCalledWith("order-1", "epayco")
    expect(mocks.updateOrderPaymentMethod.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.changeOrderStatus.mock.invocationCallOrder[0]
    )
  })

  it("empezó con Mercado Pago y pagó con ePayco (retorno con ref_payco): queda como ePayco", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue(epaycoApproved)
    mocks.getOrderById
      .mockResolvedValueOnce({ ...pendingOrder, paymentMethod: "mercadopago" })
      .mockResolvedValueOnce(paidOrder)

    await confirmPaymentByReference("ref-1", "order-1")

    expect(mocks.updateOrderPaymentMethod).toHaveBeenCalledWith("order-1", "epayco")
  })

  it("si ya estaba con la misma pasarela no reescribe nada", async () => {
    mocks.getOrderById
      .mockResolvedValueOnce({ ...pendingOrder, paymentMethod: "addi" })
      .mockResolvedValueOnce(paidOrder)

    await applyPaymentNotification({ ...accepted, paymentMethod: "addi" })

    expect(mocks.updateOrderPaymentMethod).not.toHaveBeenCalled()
    expect(mocks.changeOrderStatus).toHaveBeenCalledWith("order-1", "PAID")
  })

  it("un rechazo de ePayco no cambia la pasarela guardada", async () => {
    mocks.getOrderById.mockResolvedValue(startedWithAddi)

    await applyWebhookPaymentNotification({ ...accepted, codResponse: "2" })

    expect(mocks.updateOrderPaymentMethod).not.toHaveBeenCalled()
    expect(mocks.closeOrderWithoutPayment).toHaveBeenCalledWith("order-1", "REJECTED")
  })

  it("un monto que no cuadra no cambia la pasarela", async () => {
    mocks.getOrderById.mockResolvedValue(startedWithAddi)

    const result = await applyPaymentNotification({ ...accepted, amount: "1000", paymentMethod: "epayco" })

    expect(result.outcome).toBe("amount_mismatch")
    expect(mocks.updateOrderPaymentMethod).not.toHaveBeenCalled()
  })

  it("Mercado Pago aprobado marca el pedido como Mercado Pago", async () => {
    mocks.fetchMercadoPagoOrder.mockResolvedValue({
      id: "ORD01ABC",
      status: "processed",
      statusDetail: "accredited",
      externalReference: "order-1",
      totalAmount: "150000.00",
      totalPaidAmount: "150000.00",
    })
    mocks.getOrderById.mockResolvedValueOnce({ ...pendingOrder, paymentMethod: "epayco" }).mockResolvedValue(paidOrder)

    await confirmMercadoPagoOrder("ORD01ABC", "order-1")

    expect(mocks.updateOrderPaymentMethod).toHaveBeenCalledWith("order-1", "mercadopago")
  })
})

describe("medición de pagos rechazados y pagos para revisar", () => {
  const cancelledOrder = { ...pendingOrder, status: "CANCELLED", paymentStatus: "REJECTED", paymentMethod: "addi" }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv("NEXT_PUBLIC_EPAYCO_TEST", "false")
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.updateOrderPaymentReference.mockResolvedValue({})
    mocks.updateOrderPaymentStatusReason.mockResolvedValue({})
    mocks.closeOrderWithoutPayment.mockResolvedValue(true)
    mocks.claimOrderPaymentReview.mockResolvedValue(true)
    mocks.sendPaymentReviewAdminEmail.mockResolvedValue({ success: true })
    mocks.findOrdersByPaymentReference.mockResolvedValue([])
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("un rechazo guarda el motivo que dio la pasarela antes de cerrar el pedido", async () => {
    mocks.getOrderById.mockResolvedValue(pendingOrder)

    await applyPaymentNotification({ ...accepted, codResponse: "2", reason: "  Fondos   Insuficientes " })

    expect(mocks.updateOrderPaymentStatusReason).toHaveBeenCalledWith("order-1", "Fondos Insuficientes")
    expect(mocks.closeOrderWithoutPayment).toHaveBeenCalledWith("order-1", "REJECTED")
  })

  it("un intento abandonado también guarda su motivo", async () => {
    mocks.getOrderById.mockResolvedValue(pendingOrder)

    await applyPaymentNotification({ ...accepted, codResponse: "10", reason: "ABANDONED", paymentMethod: "addi" })

    expect(mocks.updateOrderPaymentStatusReason).toHaveBeenCalledWith("order-1", "ABANDONED")
    expect(mocks.closeOrderWithoutPayment).not.toHaveBeenCalled()
  })

  it("sin motivo no escribe nada extra", async () => {
    mocks.getOrderById.mockResolvedValue(pendingOrder)

    await applyPaymentNotification({ ...accepted, codResponse: "2" })

    expect(mocks.updateOrderPaymentStatusReason).not.toHaveBeenCalled()
  })

  it("si guardar el motivo falla, el rechazo se aplica igual", async () => {
    mocks.getOrderById.mockResolvedValue(pendingOrder)
    mocks.updateOrderPaymentStatusReason.mockRejectedValue(new Error("db caída"))

    const result = await applyPaymentNotification({ ...accepted, codResponse: "4", reason: "Error de la red" })

    expect(result.outcome).toBe("rejected")
    expect(mocks.closeOrderWithoutPayment).toHaveBeenCalledWith("order-1", "FAILED")
  })

  it("ePayco confirma un rechazo por referencia: guarda el motivo de ePayco", async () => {
    mocks.fetchEpaycoTransaction.mockResolvedValue({
      refPayco: "ref-1",
      transactionId: "tx-1",
      invoice: "order-1",
      amount: "150000",
      currencyCode: "COP",
      codResponse: "2",
      transactionState: "Rechazada",
      testRequest: "",
      responseReason: "Transacción rechazada por el banco",
    })
    mocks.getOrderById.mockResolvedValue(pendingOrder)

    await confirmPaymentByReference("ref-1")

    expect(mocks.updateOrderPaymentStatusReason).toHaveBeenCalledWith("order-1", "Transacción rechazada por el banco")
  })

  it("cobro sobre un pedido ya cancelado: lo marca para revisión y avisa al admin", async () => {
    mocks.getOrderById.mockResolvedValue(cancelledOrder)

    const result = await applyPaymentNotification({ ...accepted, paymentMethod: "epayco" })

    expect(result.outcome).toBe("late_approval")
    expect(mocks.claimOrderPaymentReview).toHaveBeenCalledWith("order-1", "late_approval", null)
    expect(mocks.sendPaymentReviewAdminEmail).toHaveBeenCalledWith({
      orderId: "order-1",
      reviewReason: "late_approval",
      paymentMethod: "epayco",
      paymentReference: "ref-1",
      orderTotal: 150000,
      paidAmount: 150000,
    })
    expect(mocks.changeOrderStatus).not.toHaveBeenCalled()
  })

  it("si la pasarela repite el cobro tardío, el aviso no se repite", async () => {
    mocks.getOrderById.mockResolvedValue(cancelledOrder)
    mocks.claimOrderPaymentReview.mockResolvedValue(false)

    const result = await applyPaymentNotification(accepted)

    expect(result.outcome).toBe("late_approval")
    expect(mocks.sendPaymentReviewAdminEmail).not.toHaveBeenCalled()
  })

  it("monto distinto: lo marca para revisión y avisa con lo cobrado", async () => {
    mocks.getOrderById.mockResolvedValue(pendingOrder)

    const result = await applyPaymentNotification({ ...accepted, amount: "1000.00" })

    expect(result.outcome).toBe("amount_mismatch")
    expect(mocks.claimOrderPaymentReview).toHaveBeenCalledWith("order-1", "amount_mismatch", null)
    expect(mocks.sendPaymentReviewAdminEmail).toHaveBeenCalledWith(
      expect.objectContaining({ reviewReason: "amount_mismatch", orderTotal: 150000, paidAmount: 1000 }),
    )
  })

  it("si el aviso falla, la respuesta a la pasarela no cambia", async () => {
    mocks.getOrderById.mockResolvedValue(cancelledOrder)
    mocks.sendPaymentReviewAdminEmail.mockRejectedValue(new Error("Resend caído"))

    const result = await applyPaymentNotification(accepted)

    expect(result.outcome).toBe("late_approval")
  })
})
