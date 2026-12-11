import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const findUnpaidOrdersSince = vi.fn()
const countUnpaidOrdersSince = vi.fn()
const findApprovedOrderContactsSince = vi.fn()
const findCheckoutWithoutOrderByCampaign = vi.fn()

vi.mock("@/server/repositories/checkout-recovery.repository", () => ({
  findUnpaidOrdersSince: (...args: unknown[]) => findUnpaidOrdersSince(...args),
  countUnpaidOrdersSince: (...args: unknown[]) => countUnpaidOrdersSince(...args),
  findApprovedOrderContactsSince: (...args: unknown[]) => findApprovedOrderContactsSince(...args),
}))

vi.mock("@/server/repositories/funnel-analytics.repository", () => ({
  findCheckoutWithoutOrderByCampaign: (...args: unknown[]) => findCheckoutWithoutOrderByCampaign(...args),
}))

const {
  DEFAULT_RECOVERY_WINDOW,
  RECOVERY_LIST_LIMIT,
  buildRecoveryMessage,
  getCheckoutRecoveryReport,
  markPaidLater,
  parseRecoveryWindow,
  toRecoveryRow,
} = await import("../checkout-recovery.service")

const NOW = new Date("2026-12-10T12:00:00.000Z")
const DAY = 24 * 60 * 60 * 1000

function unpaidOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: "cmorderabcd1234",
    createdAt: new Date("2026-12-09T15:00:00.000Z"),
    status: "PENDING",
    paymentStatus: "PENDING",
    paymentMethod: "epayco",
    total: 289000,
    customerName: "Laura Gómez",
    customerPhone: "3001234567",
    customerEmail: "laura@correo.com",
    attributionUtmCampaign: "black_week",
    attributionUtmTerm: "120200000000002",
    attributionUtmContent: "120200000000003",
    items: [
      {
        quantity: 1,
        unitPrice: 289000,
        product: { name: "Vans Old Skool", slug: "vans-old-skool" },
        variant: { size: "40", color: "Negro" },
      },
    ],
    ...overrides,
  }
}

beforeEach(() => {
  findUnpaidOrdersSince.mockReset().mockResolvedValue([])
  countUnpaidOrdersSince.mockReset().mockResolvedValue(0)
  findApprovedOrderContactsSince.mockReset().mockResolvedValue([])
  findCheckoutWithoutOrderByCampaign.mockReset().mockResolvedValue([])
})

describe("parseRecoveryWindow", () => {
  it("acepta 1, 7 y 30 días; lo demás cae en la ventana por defecto", () => {
    expect(parseRecoveryWindow("1")).toBe(1)
    expect(parseRecoveryWindow("30")).toBe(30)
    expect(parseRecoveryWindow("90")).toBe(DEFAULT_RECOVERY_WINDOW)
    expect(parseRecoveryWindow(undefined)).toBe(DEFAULT_RECOVERY_WINDOW)
    expect(parseRecoveryWindow("abc")).toBe(DEFAULT_RECOVERY_WINDOW)
  })
})

describe("buildRecoveryMessage", () => {
  it("saluda por el primer nombre y cita el número de pedido", () => {
    expect(buildRecoveryMessage("Laura Gómez", "ABCD1234")).toBe(
      "Hola Laura, te escribimos de One Star. Vimos que tu pedido #ABCD1234 quedó sin pagar. ¿Te ayudamos a terminarlo?",
    )
  })

  it("sin nombre saluda genérico", () => {
    expect(buildRecoveryMessage(null, "ABCD1234")).toMatch(/^Hola, te escribimos de One Star/)
    expect(buildRecoveryMessage("   ", "ABCD1234")).toMatch(/^Hola, te escribimos/)
  })
})

describe("toRecoveryRow", () => {
  it("arma la fila con productos, estado en español, UTM y enlace de WhatsApp con el 57", () => {
    const row = toRecoveryRow(unpaidOrder() as never, [])

    expect(row).toMatchObject({
      id: "cmorderabcd1234",
      reference: "ABCD1234",
      customerName: "Laura Gómez",
      phone: "3001234567",
      total: 289000,
      paymentStatus: "PENDING",
      paymentStatusLabel: "Pendiente",
      utmCampaign: "black_week",
      utmTerm: "120200000000002",
      utmContent: "120200000000003",
      paidLater: false,
      items: [{ name: "Vans Old Skool", slug: "vans-old-skool", size: "40", color: "Negro", quantity: 1 }],
    })
    expect(row.whatsappUrl).toMatch(/^https:\/\/wa\.me\/573001234567\?text=/)
    expect(decodeURIComponent(row.whatsappUrl!.split("text=")[1])).toContain("pedido #ABCD1234")
  })

  it("etiqueta rechazados, fallidos y vencidos", () => {
    expect(toRecoveryRow(unpaidOrder({ paymentStatus: "REJECTED" }) as never, []).paymentStatusLabel).toBe("Rechazado")
    expect(toRecoveryRow(unpaidOrder({ paymentStatus: "FAILED" }) as never, []).paymentStatusLabel).toBe("Fallido")
    expect(toRecoveryRow(unpaidOrder({ paymentStatus: "EXPIRED" }) as never, []).paymentStatusLabel).toBe("Vencido")
  })

  it("sin teléfono no hay enlace y una variante borrada no rompe la fila", () => {
    const row = toRecoveryRow(
      unpaidOrder({
        customerPhone: null,
        items: [{ quantity: 2, unitPrice: 1, product: { name: "Medias", slug: "medias" }, variant: null }],
      }) as never,
      [],
    )

    expect(row.whatsappUrl).toBeNull()
    expect(row.items).toEqual([{ name: "Medias", slug: "medias", size: null, color: null, quantity: 2 }])
  })
})

describe("markPaidLater", () => {
  const order = unpaidOrder()

  it("marca a quien pagó otro pedido después, por teléfono (con o sin 57)", () => {
    expect(
      markPaidLater(order as never, [
        { createdAt: new Date("2026-12-09T16:00:00.000Z"), customerPhone: "573001234567", customerEmail: null },
      ]),
    ).toBe(true)
  })

  it("marca por correo sin importar mayúsculas", () => {
    expect(
      markPaidLater(order as never, [
        { createdAt: new Date("2026-12-10T08:00:00.000Z"), customerPhone: null, customerEmail: " LAURA@correo.com " },
      ]),
    ).toBe(true)
  })

  it("una compra ANTERIOR al pedido sin pagar no cuenta", () => {
    expect(
      markPaidLater(order as never, [
        { createdAt: new Date("2026-12-01T08:00:00.000Z"), customerPhone: "3001234567", customerEmail: null },
      ]),
    ).toBe(false)
  })

  it("otra persona no cuenta, y un pedido sin contacto nunca se marca", () => {
    const otherBuyer = [
      { createdAt: new Date("2026-12-10T08:00:00.000Z"), customerPhone: "3109999999", customerEmail: "otro@correo.com" },
    ]
    expect(markPaidLater(order as never, otherBuyer)).toBe(false)
    expect(markPaidLater(unpaidOrder({ customerPhone: null, customerEmail: null }) as never, otherBuyer)).toBe(false)
  })
})

describe("getCheckoutRecoveryReport", () => {
  it("consulta la ventana pedida y arma el reporte", async () => {
    findUnpaidOrdersSince.mockResolvedValue([unpaidOrder()])
    countUnpaidOrdersSince.mockResolvedValue(1)
    findCheckoutWithoutOrderByCampaign.mockResolvedValue([{ campaign: null, visitors: 14 }])

    const report = await getCheckoutRecoveryReport(30, NOW)

    const since = new Date(NOW.getTime() - 30 * DAY)
    expect(findUnpaidOrdersSince).toHaveBeenCalledWith(since, RECOVERY_LIST_LIMIT)
    expect(countUnpaidOrdersSince).toHaveBeenCalledWith(since)
    expect(findApprovedOrderContactsSince).toHaveBeenCalledWith(since)
    expect(findCheckoutWithoutOrderByCampaign).toHaveBeenCalledWith(since, 25)
    expect(report.days).toBe(30)
    expect(report.total).toBe(1)
    expect(report.orders).toHaveLength(1)
    expect(report.checkoutWithoutOrder).toEqual([{ campaign: null, visitors: 14 }])
  })

  it("usa 7 días por defecto", async () => {
    await getCheckoutRecoveryReport(undefined, NOW)

    expect(findUnpaidOrdersSince).toHaveBeenCalledWith(new Date(NOW.getTime() - 7 * DAY), RECOVERY_LIST_LIMIT)
  })
})
