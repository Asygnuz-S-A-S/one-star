import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const queryRaw = vi.fn()

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    $queryRaw: (...args: unknown[]) => queryRaw(...args),
  },
}))

const {
  findAddedToCartNotPurchased,
  findCheckoutWithoutOrderByCampaign,
  findFirstFunnelEventAt,
  findFunnelBreakdown,
  findFunnelSteps,
  findPaymentErrors,
  findPaymentReturns,
} = await import("../funnel-analytics.repository")

const SINCE = new Date("2026-12-03T00:00:00.000Z")

/** Texto SQL que recibió Prisma, con los fragmentos anidados ya expandidos. */
function sqlText(call = 0): string {
  const [first, ...values] = queryRaw.mock.calls[call] ?? []
  const render = (value: unknown) =>
    value && typeof value === "object" && "sql" in value ? String((value as { sql: string }).sql) : "?"
  if (Array.isArray(first)) {
    return (first as string[]).map((part, i) => part + (i < values.length ? render(values[i]) : "")).join("")
  }
  return render(first)
}

/** Parámetros enviados (los fragmentos anidados aportan los suyos). */
function sqlValues(call = 0): unknown[] {
  const [first, ...values] = queryRaw.mock.calls[call] ?? []
  const out: unknown[] = []
  const collect = (value: unknown) => {
    if (value && typeof value === "object" && "values" in value && "sql" in value) {
      out.push(...(value as { values: unknown[] }).values)
    } else out.push(value)
  }
  if (Array.isArray(first)) values.forEach(collect)
  else collect(first)
  return out
}

const counts = (n: number[]) => ({
  visitors: BigInt(n[0]),
  step_1: BigInt(n[1]),
  step_2: BigInt(n[2]),
  step_3: BigInt(n[3]),
  step_4: BigInt(n[4]),
  step_5: BigInt(n[5]),
  step_6: BigInt(n[6]),
})

beforeEach(() => {
  queryRaw.mockReset().mockResolvedValue([])
})

describe("findFunnelSteps", () => {
  it("convierte los conteos por paso a números", async () => {
    queryRaw.mockResolvedValue([counts([500, 300, 60, 40, 20, 15, 8])])

    await expect(findFunnelSteps(SINCE)).resolves.toEqual({
      visitors: 500,
      steps: [300, 60, 40, 20, 15, 8],
    })
  })

  it("sin filas devuelve ceros", async () => {
    await expect(findFunnelSteps(SINCE)).resolves.toEqual({ visitors: 0, steps: [0, 0, 0, 0, 0, 0] })
  })

  it("une los eventos con los pedidos: crear pedido = paso 4, pago aprobado = paso 6", async () => {
    await findFunnelSteps(SINCE)

    const sql = sqlText()
    expect(sql).toContain(`WHEN 'ADD_TO_CART' THEN 2`)
    expect(sql).toContain(`WHEN 'BEGIN_CHECKOUT' THEN 3`)
    expect(sql).toContain(`WHEN 'PAYMENT_OPENED' THEN 5`)
    // Un error de pago no es haber abierto la pasarela.
    expect(sql).toContain(`WHEN 'PAYMENT_ERROR' THEN 4`)
    expect(sql).toContain(`INNER JOIN "WebVisitor" v ON v."anonId" = o."webVisitorId"`)
    expect(sql).toContain(`o."paymentStatus" = 'APPROVED'`)
    // La vista de la página de éxito no es compra (también la ve un pago rechazado).
    expect(sql).not.toContain(`'PURCHASE' THEN`)
    expect(sqlValues()).toContain(SINCE)
  })
})

describe("findFunnelBreakdown", () => {
  it("por campaña agrupa por campaña, fuente y medio", async () => {
    queryRaw.mockResolvedValue([
      {
        campaign: "black_week",
        source: "meta",
        medium: "paid",
        term: null,
        content: null,
        ...counts([120, 80, 20, 12, 6, 5, 3]),
      },
    ])

    const rows = await findFunnelBreakdown(SINCE, "campaign", 25)

    expect(rows).toEqual([
      {
        campaign: "black_week",
        source: "meta",
        medium: "paid",
        term: null,
        content: null,
        visitors: 120,
        steps: [80, 20, 12, 6, 5, 3],
      },
    ])
    const sql = sqlText()
    expect(sql).toContain(`GROUP BY 1, 2, 3`)
    expect(sql).toContain(`NULLIF(trim(v."utmCampaign"), '') IS NOT NULL`)
    expect(sqlValues()).toContain(25)
  })

  it("por conjunto usa utm_term con la campaña al lado", async () => {
    await findFunnelBreakdown(SINCE, "term", 10)

    const sql = sqlText()
    expect(sql).toContain(`NULLIF(trim(v."utmTerm"), '') AS term`)
    expect(sql).toContain(`NULLIF(trim(v."utmTerm"), '') IS NOT NULL`)
    expect(sql).toContain(`GROUP BY 1, 4`)
  })

  it("por anuncio usa utm_content", async () => {
    await findFunnelBreakdown(SINCE, "content", 10)

    const sql = sqlText()
    expect(sql).toContain(`NULLIF(trim(v."utmContent"), '') AS content`)
    expect(sql).toContain(`NULLIF(trim(v."utmContent"), '') IS NOT NULL`)
    expect(sql).toContain(`GROUP BY 1, 4, 5`)
  })
})

describe("findFirstFunnelEventAt", () => {
  it("devuelve la fecha del primer evento explícito", async () => {
    const first = new Date("2026-12-10T15:00:00.000Z")
    queryRaw.mockResolvedValue([{ first_at: first }])

    await expect(findFirstFunnelEventAt()).resolves.toBe(first)
  })

  it("null si todavía no hay ninguno", async () => {
    queryRaw.mockResolvedValue([{ first_at: null }])
    await expect(findFirstFunnelEventAt()).resolves.toBeNull()
    queryRaw.mockResolvedValue([])
    await expect(findFirstFunnelEventAt()).resolves.toBeNull()
  })
})

describe("findAddedToCartNotPurchased", () => {
  it("cuenta personas y unidades de quienes no compraron ese producto", async () => {
    queryRaw.mockResolvedValue([{ slug: "vans-old-skool", people: BigInt(9), units: "11" }])

    const rows = await findAddedToCartNotPurchased(SINCE, 10)

    expect(rows).toEqual([{ slug: "vans-old-skool", people: 9, units: 11 }])
    const sql = sqlText()
    expect(sql).toContain(`e."type" = 'ADD_TO_CART'`)
    expect(sql).toContain(`p."slug" = e."productSlug"`)
    expect(sql).toContain(`o."paymentStatus" = 'APPROVED'`)
  })

  it("unidades nulas cuentan como cero", async () => {
    queryRaw.mockResolvedValue([{ slug: "x", people: BigInt(1), units: null }])
    await expect(findAddedToCartNotPurchased(SINCE, 10)).resolves.toEqual([{ slug: "x", people: 1, units: 0 }])
  })
})

describe("findPaymentErrors", () => {
  it("agrupa por motivo y proveedor con el último detalle", async () => {
    const lastAt = new Date("2026-12-09T20:00:00.000Z")
    queryRaw.mockResolvedValue([
      {
        reason: "script_load_failed",
        provider: "epayco",
        events: BigInt(4),
        people: BigInt(3),
        last_at: lastAt,
        last_detail: null,
      },
    ])

    await expect(findPaymentErrors(SINCE, 20)).resolves.toEqual([
      { reason: "script_load_failed", provider: "epayco", events: 4, people: 3, lastAt, lastDetail: null },
    ])
    expect(sqlText()).toContain(`e."type" = 'PAYMENT_ERROR'`)
  })
})

describe("findPaymentReturns", () => {
  it("cuenta las vueltas de la pasarela por estado", async () => {
    queryRaw.mockResolvedValue([{ status: "rejected", events: BigInt(5), people: BigInt(4) }])

    await expect(findPaymentReturns(SINCE)).resolves.toEqual([{ status: "rejected", events: 5, people: 4 }])
    expect(sqlText()).toContain(`e."type" = 'PAYMENT_RETURNED'`)
  })
})

describe("findCheckoutWithoutOrderByCampaign", () => {
  it("cuenta, por campaña, a quien fue a pagar y no creó pedido", async () => {
    queryRaw.mockResolvedValue([
      { campaign: "black_week", visitors: BigInt(12) },
      { campaign: null, visitors: BigInt(30) },
    ])

    await expect(findCheckoutWithoutOrderByCampaign(SINCE, 25)).resolves.toEqual([
      { campaign: "black_week", visitors: 12 },
      { campaign: null, visitors: 30 },
    ])
    const sql = sqlText()
    expect(sql).toContain(`e."type" = 'BEGIN_CHECKOUT'`)
    expect(sql).toContain(`x."type" = 'ORDER_CREATED'`)
    expect(sql).toContain(`o."webVisitorId" = v."anonId"`)
  })
})
