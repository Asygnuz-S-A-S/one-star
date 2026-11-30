import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const repo = vi.hoisted(() => ({
  findExistingBrandIds: vi.fn(),
  findPublishedProductsByBrands: vi.fn(),
  setProductsSalePrice: vi.fn(),
  clearProductsSale: vi.fn(),
}))
vi.mock("@/server/repositories/brand-discount.repository", () => repo)

import { calcularPrecioOferta, setBrandDiscount } from "../brand-discount.service"

beforeEach(() => {
  vi.clearAllMocks()
  repo.findExistingBrandIds.mockResolvedValue(["vans", "converse"])
  repo.findPublishedProductsByBrands.mockResolvedValue([
    { id: "p1", basePrice: 476100 },
    { id: "p2", basePrice: 476100 },
    { id: "p3", basePrice: 329900 },
  ])
  repo.setProductsSalePrice.mockImplementation(async (ids: string[]) => ids.length)
  repo.clearProductsSale.mockImplementation(async (ids: string[]) => ids.length)
})

describe("calcularPrecioOferta", () => {
  it("redondea a la centena más cercana", () => {
    expect(calcularPrecioOferta(476100, 15)).toBe(404700) // 404.685 -> 404.700
    expect(calcularPrecioOferta(329900, 10)).toBe(296900) // 296.910 -> 296.900
  })

  it("nunca queda por encima del precio normal ni en cero", () => {
    expect(calcularPrecioOferta(100, 0)).toBe(100)
    expect(calcularPrecioOferta(50, 90)).toBeGreaterThan(0)
    expect(calcularPrecioOferta(50, 90)).toBeLessThanOrEqual(50)
  })
})

describe("setBrandDiscount", () => {
  it("aplica el porcentaje a todos los productos publicados de las marcas", async () => {
    const result = await setBrandDiscount({ porcentaje: 15, marcaIds: ["vans", "converse"] })

    expect(result).toMatchObject({ porcentaje: 15, marcas: 2, productos: 3, actualizados: 3 })
    expect(result.ejemplo).toEqual({ precio: 476100, oferta: 404700 })
  })

  it("agrupa los productos que comparten precio en una sola escritura", async () => {
    await setBrandDiscount({ porcentaje: 15, marcaIds: ["vans", "converse"] })

    expect(repo.setProductsSalePrice).toHaveBeenCalledTimes(2)
    expect(repo.setProductsSalePrice).toHaveBeenCalledWith(["p1", "p2"], 404700)
    expect(repo.setProductsSalePrice).toHaveBeenCalledWith(["p3"], 280400)
  })

  it("calcula siempre sobre el precio normal: repetirlo no encadena descuentos", async () => {
    await setBrandDiscount({ porcentaje: 15, marcaIds: ["vans", "converse"] })
    const primera = repo.setProductsSalePrice.mock.calls.map((c) => c[1])
    repo.setProductsSalePrice.mockClear()
    await setBrandDiscount({ porcentaje: 15, marcaIds: ["vans", "converse"] })

    expect(repo.setProductsSalePrice.mock.calls.map((c) => c[1])).toEqual(primera)
  })

  it("porcentaje 0 quita la oferta y vuelve al precio lleno", async () => {
    const result = await setBrandDiscount({ porcentaje: 0, marcaIds: ["vans", "converse"] })

    expect(repo.clearProductsSale).toHaveBeenCalledWith(["p1", "p2", "p3"])
    expect(repo.setProductsSalePrice).not.toHaveBeenCalled()
    expect(result).toMatchObject({ porcentaje: 0, actualizados: 3, ejemplo: null })
  })

  it("rechaza porcentajes inválidos", async () => {
    await expect(setBrandDiscount({ porcentaje: -5, marcaIds: ["vans"] })).rejects.toThrow()
    await expect(setBrandDiscount({ porcentaje: 95, marcaIds: ["vans"] })).rejects.toThrow()
    await expect(setBrandDiscount({ porcentaje: 12.5, marcaIds: ["vans"] })).rejects.toThrow()
    await expect(setBrandDiscount({ porcentaje: 15, marcaIds: [] })).rejects.toThrow()
    expect(repo.setProductsSalePrice).not.toHaveBeenCalled()
  })

  it("falla si alguna marca no existe o está inactiva", async () => {
    repo.findExistingBrandIds.mockResolvedValue(["vans"])
    await expect(
      setBrandDiscount({ porcentaje: 15, marcaIds: ["vans", "fantasma"] })
    ).rejects.toThrow(/no existe o está inactiva/)
    expect(repo.setProductsSalePrice).not.toHaveBeenCalled()
  })

  it("falla si las marcas no tienen productos publicados", async () => {
    repo.findPublishedProductsByBrands.mockResolvedValue([])
    await expect(
      setBrandDiscount({ porcentaje: 15, marcaIds: ["vans", "converse"] })
    ).rejects.toThrow(/productos publicados/)
  })

  it("ignora precios corruptos en lugar de escribir una oferta inválida", async () => {
    repo.findPublishedProductsByBrands.mockResolvedValue([
      { id: "p1", basePrice: 0 },
      { id: "p2", basePrice: null },
      { id: "p3", basePrice: 200000 },
    ])

    const result = await setBrandDiscount({ porcentaje: 10, marcaIds: ["vans", "converse"] })

    expect(repo.setProductsSalePrice).toHaveBeenCalledTimes(1)
    expect(repo.setProductsSalePrice).toHaveBeenCalledWith(["p3"], 180000)
    expect(result.actualizados).toBe(1)
  })

  it("no toca los productos que ya tienen un descuento mayor (p. ej. -30 % puesto a mano)", async () => {
    repo.findPublishedProductsByBrands.mockResolvedValue([
      { id: "p1", basePrice: 400000, isOnSale: true, salePrice: 280000 }, // ya -30 %: se respeta
      { id: "p2", basePrice: 400000, isOnSale: true, salePrice: 380000 }, // -5 %: sube a -15 %
      { id: "p3", basePrice: 400000, isOnSale: false, salePrice: null },
    ])
    const result = await setBrandDiscount({ porcentaje: 15, marcaIds: ["vans", "converse"] })
    expect(result.conMayorDescuento).toBe(1)
    expect(repo.setProductsSalePrice).toHaveBeenCalledWith(["p2", "p3"], 340000)
  })

  it("con respetarMayorDescuento: false deja todos los productos con el mismo descuento", async () => {
    repo.findPublishedProductsByBrands.mockResolvedValue([
      { id: "p1", basePrice: 400000, isOnSale: true, salePrice: 280000 },
    ])
    const result = await setBrandDiscount({ porcentaje: 15, marcaIds: ["vans", "converse"], respetarMayorDescuento: false })
    expect(result.conMayorDescuento).toBe(0)
    expect(repo.setProductsSalePrice).toHaveBeenCalledWith(["p1"], 340000)
  })
})

