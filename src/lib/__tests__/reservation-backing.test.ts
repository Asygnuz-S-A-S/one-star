import { describe, expect, it } from "vitest"
import {
  planBackingTransfer,
  planReservationBacking,
  unitsToReturn,
  type ReservedLine,
} from "../reservation-backing"
import { planStockSync } from "../stock-sync"

const T0 = new Date("2026-12-23T23:12:00.000Z")
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000)

describe("planReservationBacking", () => {
  const line = (id: string, quantity: number, createdAt: Date, unbackedQuantity = 0, variantId = "v1"): ReservedLine => ({
    id,
    variantId,
    quantity,
    unbackedQuantity,
    orderCreatedAt: createdAt,
  })

  it("el archivo cubre todo lo apartado: nada queda sin respaldo", () => {
    expect(planReservationBacking([line("a", 1, T0)], new Map([["v1", 3]]))).toEqual({ changes: [], unbackedUnits: 0 })
  })

  it("el archivo trae menos que lo apartado: el faltante va a los pedidos más nuevos", () => {
    const plan = planReservationBacking(
      [line("viejo", 1, T0), line("nuevo", 1, minutes(5)), line("medio", 2, minutes(2))],
      new Map([["v1", 2]])
    )
    expect(plan.unbackedUnits).toBe(2)
    expect(plan.changes).toEqual([
      { id: "nuevo", unbackedQuantity: 1 },
      { id: "medio", unbackedQuantity: 1 },
    ])
  })

  it("si el archivo vuelve a traer unidades, la reserva recupera su respaldo", () => {
    const plan = planReservationBacking([line("a", 1, T0, 1)], new Map([["v1", 1]]))
    expect(plan).toEqual({ changes: [{ id: "a", unbackedQuantity: 0 }], unbackedUnits: 0 })
  })

  it("es idempotente y no toca variantes que no vienen en el archivo", () => {
    const lines = [line("a", 2, T0, 2), line("b", 1, T0, 0, "otra")]
    expect(planReservationBacking(lines, new Map([["v1", 0]]))).toEqual({ changes: [], unbackedUnits: 2 })
  })

  it("trata existencias negativas o decimales del ERP como enteros no negativos", () => {
    expect(planReservationBacking([line("a", 1, T0)], new Map([["v1", -4]])).unbackedUnits).toBe(1)
    expect(planReservationBacking([line("a", 2, T0)], new Map([["v1", 1.9]])).unbackedUnits).toBe(1)
  })

  it("empate de fecha: el resultado no depende del orden de lectura", () => {
    const a = planReservationBacking([line("x", 1, T0), line("y", 1, T0)], new Map([["v1", 1]]))
    const b = planReservationBacking([line("y", 1, T0), line("x", 1, T0)], new Map([["v1", 1]]))
    expect(a).toEqual(b)
  })
})

describe("unitsToReturn", () => {
  it("devuelve solo las unidades respaldadas", () => {
    expect(unitsToReturn({ quantity: 2, unbackedQuantity: 0 })).toBe(2)
    expect(unitsToReturn({ quantity: 2, unbackedQuantity: 1 })).toBe(1)
    expect(unitsToReturn({ quantity: 1, unbackedQuantity: 1 })).toBe(0)
    expect(unitsToReturn({ quantity: 1, unbackedQuantity: 5 })).toBe(0)
    expect(unitsToReturn({ quantity: 3 })).toBe(3)
  })
})

describe("planBackingTransfer", () => {
  it("pasa el faltante a otras reservas de la talla, más nuevas primero, sin pasarse de su cantidad", () => {
    const result = planBackingTransfer(2, [
      { id: "vieja", quantity: 2, unbackedQuantity: 0, orderCreatedAt: T0 },
      { id: "nueva", quantity: 1, unbackedQuantity: 0, orderCreatedAt: minutes(9) },
    ])
    expect(result).toEqual({
      changes: [
        { id: "nueva", unbackedQuantity: 1 },
        { id: "vieja", unbackedQuantity: 1 },
      ],
      leftover: 0,
    })
  })

  it("sin otras reservas con respaldo, avisa lo que quedó vendido sin existencias", () => {
    expect(planBackingTransfer(1, [{ id: "a", quantity: 1, unbackedQuantity: 1, orderCreatedAt: T0 }])).toEqual({
      changes: [],
      leftover: 1,
    })
  })
})

/**
 * Simulación de punta a punta de una talla: reservas del checkout, cargas del
 * archivo de Mekano (mismo cálculo que /api/integrations/stock-sync), pagos y
 * liberaciones (mismo cálculo que el repositorio de pedidos).
 */
class Talla {
  stock: number
  lines: ReservedLine[] = []
  private readonly sku = "1176650-VWY_8.5"

  constructor(stock: number) {
    this.stock = stock
  }

  reservar(id: string, quantity: number, createdAt: Date) {
    if (this.stock < quantity) throw new Error("sin stock para reservar")
    this.stock -= quantity
    this.lines.push({ id, variantId: "v85", quantity, unbackedQuantity: 0, orderCreatedAt: createdAt })
  }

  cargarArchivo(existencias: number) {
    const reserved = this.lines.reduce((total, line) => total + line.quantity, 0)
    const plan = planStockSync({
      items: [{ sku: this.sku, stock: existencias }],
      variants: [{ id: "v85", sku: this.sku, stock: this.stock }],
      reserved: new Map([["v85", reserved]]),
    })
    for (const update of plan.updates) this.stock = update.stockAfter
    const backing = planReservationBacking(this.lines, plan.fileStockByVariant)
    for (const change of backing.changes) {
      const line = this.lines.find((l) => l.id === change.id)!
      line.unbackedQuantity = change.unbackedQuantity
    }
    return plan
  }

  liberar(id: string) {
    const line = this.lines.find((l) => l.id === id)!
    this.lines = this.lines.filter((l) => l.id !== id)
    this.stock += unitsToReturn(line)
  }

  pagar(id: string) {
    const line = this.lines.find((l) => l.id === id)!
    this.lines = this.lines.filter((l) => l.id !== id)
    // La reserva se consume (el stock ya estaba descontado) y el faltante pasa a otras reservas.
    const { changes, leftover } = planBackingTransfer(line.unbackedQuantity, this.lines)
    for (const change of changes) this.lines.find((l) => l.id === change.id)!.unbackedQuantity = change.unbackedQuantity
    return leftover
  }
}

describe("stock fantasma por reservas liberadas después de una carga de stock", () => {
  it("(a) caso #AYL4TCG2: aparta la última, Mekano la trae en 0 y el pago vence → la talla queda en 0", () => {
    const talla = new Talla(1)
    talla.reservar("AYL4TCG2", 1, T0)
    expect(talla.stock).toBe(0)

    const plan = talla.cargarArchivo(0)
    expect(plan.unbackedReservations).toBe(1)
    expect(talla.stock).toBe(0)

    talla.liberar("AYL4TCG2")
    expect(talla.stock).toBe(0)
  })

  it("(b) Mekano trae 1 con 1 apartada → queda en 0 y al liberar vuelve a 1", () => {
    const talla = new Talla(1)
    talla.reservar("p1", 1, T0)

    const plan = talla.cargarArchivo(1)
    expect(plan.unbackedReservations).toBe(0)
    expect(talla.stock).toBe(0)

    talla.liberar("p1")
    expect(talla.stock).toBe(1)
  })

  it("(c) dos pedidos apartados y Mekano con 1 → solo uno devuelve su unidad", () => {
    const talla = new Talla(2)
    talla.reservar("viejo", 1, T0)
    talla.reservar("nuevo", 1, minutes(10))

    talla.cargarArchivo(1)
    expect(talla.stock).toBe(0)

    talla.liberar("nuevo")
    talla.liberar("viejo")
    expect(talla.stock).toBe(1)
  })

  it("(c) el orden de las liberaciones no cambia el resultado", () => {
    const talla = new Talla(2)
    talla.reservar("viejo", 1, T0)
    talla.reservar("nuevo", 1, minutes(10))
    talla.cargarArchivo(1)

    talla.liberar("viejo")
    talla.liberar("nuevo")
    expect(talla.stock).toBe(1)
  })

  it("pago aprobado de la reserva sin respaldo: la otra reserva ya no devuelve la unidad vendida", () => {
    const talla = new Talla(2)
    talla.reservar("viejo", 1, T0)
    talla.reservar("nuevo", 1, minutes(10))
    talla.cargarArchivo(1) // queda 1 unidad física para 2 reservas: "nuevo" sin respaldo

    expect(talla.pagar("nuevo")).toBe(0) // se queda con la unidad que existía
    talla.liberar("viejo")
    expect(talla.stock).toBe(0)
  })

  it("pago aprobado de la reserva con respaldo: la otra (sin respaldo) no devuelve nada", () => {
    const talla = new Talla(2)
    talla.reservar("viejo", 1, T0)
    talla.reservar("nuevo", 1, minutes(10))
    talla.cargarArchivo(1)

    expect(talla.pagar("viejo")).toBe(0)
    talla.liberar("nuevo")
    expect(talla.stock).toBe(0)
  })

  it("pago aprobado de una reserva sin respaldo y sin otras reservas: nunca deja stock negativo y avisa", () => {
    const talla = new Talla(1)
    talla.reservar("p1", 1, T0)
    talla.cargarArchivo(0)

    expect(talla.pagar("p1")).toBe(1)
    expect(talla.stock).toBe(0)
  })

  it("si la unidad vuelve a bodega en una carga posterior, la reserva recupera su respaldo", () => {
    const talla = new Talla(1)
    talla.reservar("p1", 1, T0)
    talla.cargarArchivo(0)
    talla.cargarArchivo(1) // p. ej. un cambio devuelto a la bodega web
    expect(talla.stock).toBe(0)

    talla.liberar("p1")
    expect(talla.stock).toBe(1)
  })

  it("sin cargas de archivo entre la reserva y la liberación todo sigue como antes", () => {
    const talla = new Talla(3)
    talla.reservar("p1", 2, T0)
    talla.liberar("p1")
    expect(talla.stock).toBe(3)
  })
})
