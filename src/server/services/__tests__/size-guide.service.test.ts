import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const repo = vi.hoisted(() => ({
  findManySizeGuides: vi.fn(),
  findActiveSizeGuides: vi.fn(),
  findSizeGuideById: vi.fn(),
  createSizeGuideRecord: vi.fn(),
  updateSizeGuideRecord: vi.fn(),
  deleteSizeGuideRecord: vi.fn(),
  findProductsByCodes: vi.fn(),
}))

vi.mock("../../repositories/size-guide.repository", () => repo)

import {
  createSizeGuide,
  deleteSizeGuide,
  getSizeGuideForProduct,
  getSizeGuidesForAdmin,
  pickSizeGuide,
  productCodes,
  updateSizeGuide,
} from "../size-guide.service"
import type { SizeGuideInput } from "../../validators/size-guide.validator"

function guide(id: string, references: string[], extra: Record<string, unknown> = {}) {
  return {
    id,
    name: `Guía ${id}`,
    brandId: "b-converse",
    brand: { id: "b-converse", name: "Converse" },
    imageUrl: `https://res.cloudinary.com/demo/${id}.png`,
    chartText: null,
    note: null,
    references,
    isActive: true,
    createdAt: new Date("2026-12-29T00:00:00Z"),
    updatedAt: new Date("2026-12-29T00:00:00Z"),
    ...extra,
  }
}

const input = (references: string[], isActive = true): SizeGuideInput => ({
  name: "Guía de tallas Converse One Star",
  brandId: null,
  imageUrl: "https://res.cloudinary.com/demo/one-star.png",
  chartText: "US | COL | CM",
  note: null,
  references,
  isActive,
})

beforeEach(() => vi.clearAllMocks())

describe("size-guide.service", () => {
  it("los códigos de un producto son su slug y el SKU base de cada variante", () => {
    expect(productCodes({ slug: "A16123C", variants: [{ sku: "A16123C_7" }, { sku: "A16123C_8" }, { sku: null }] })).toEqual(["A16123C"])
    expect(productCodes({ slug: "tenis-x", variants: [{ sku: "162050C_9" }] })).toEqual(["tenis-x", "162050C"])
    expect(productCodes({ slug: "solo-slug" })).toEqual(["solo-slug"])
  })

  it("elige la guía de la referencia o null si usa la de la marca", () => {
    const guides = [guide("one-star", ["A16123", "A20116C"]), guide("unisex", ["A08263C"])] as never
    expect(pickSizeGuide({ slug: "A16123C" }, guides)).toEqual({
      name: "Guía one-star",
      imageUrl: "https://res.cloudinary.com/demo/one-star.png",
      note: null,
      chartText: null,
    })
    expect(pickSizeGuide({ slug: "x", variants: [{ sku: "A08263C_9" }] }, guides)?.name).toBe("Guía unisex")
    expect(pickSizeGuide({ slug: "162050C" }, guides)).toBeNull()
    expect(pickSizeGuide({ slug: "A16123C" }, [])).toBeNull()
  })

  it("getSizeGuideForProduct usa las guías activas y no rompe la ficha si la consulta falla", async () => {
    repo.findActiveSizeGuides.mockResolvedValueOnce([guide("one-star", ["A16123"])])
    await expect(getSizeGuideForProduct({ slug: "A16123C" })).resolves.toMatchObject({ name: "Guía one-star" })

    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    repo.findActiveSizeGuides.mockRejectedValueOnce(new Error("db caída"))
    await expect(getSizeGuideForProduct({ slug: "A16123C" })).resolves.toBeNull()
    spy.mockRestore()
  })

  it("para el admin marca las referencias que no existen en el catálogo", async () => {
    repo.findManySizeGuides.mockResolvedValue([guide("one-star", ["A16123", "A20318", "A2013"], { brand: null, brandId: null })])
    repo.findProductsByCodes.mockResolvedValue([{ slug: "A16123C", name: "CHUCK", isPublished: true, variants: [{ sku: "A16123C_7" }] }])

    const [dto] = await getSizeGuidesForAdmin()

    expect(repo.findProductsByCodes.mock.calls[0][0]).toEqual(["A16123", "A16123C", "A20318", "A20318C", "A2013", "A2013C"])
    expect(dto.unmatchedReferences).toEqual(["A20318", "A2013"])
    expect(dto.brandName).toBeNull()
    expect(dto.updatedAt).toBe("2026-12-29T00:00:00.000Z")
  })

  it("crea una guía si ninguna referencia está en otra guía activa", async () => {
    repo.findActiveSizeGuides.mockResolvedValue([guide("unisex", ["A08263C"])])
    await createSizeGuide(input(["A16123", "A20116C"]))
    expect(repo.createSizeGuideRecord.mock.calls[0][0]).toMatchObject({ references: ["A16123", "A20116C"], chartText: "US | COL | CM" })
  })

  it("no deja poner la misma referencia en dos guías activas (con o sin C)", async () => {
    repo.findActiveSizeGuides.mockResolvedValue([guide("unisex", ["A16660C"])])
    await expect(createSizeGuide(input(["A16123", "A16660"]))).rejects.toThrow('La referencia A16660 ya está en la guía "Guía unisex"')
    expect(repo.createSizeGuideRecord).not.toHaveBeenCalled()
  })

  it("una guía inactiva puede repetir referencias", async () => {
    repo.findActiveSizeGuides.mockResolvedValue([guide("unisex", ["A16660C"])])
    await createSizeGuide(input(["A16660"], false))
    expect(repo.findActiveSizeGuides).not.toHaveBeenCalled()
    expect(repo.createSizeGuideRecord).toHaveBeenCalled()
  })

  it("al editar no se compara consigo misma y falla si la guía no existe", async () => {
    repo.findSizeGuideById.mockResolvedValueOnce(guide("one-star", ["A16123"]))
    repo.findActiveSizeGuides.mockResolvedValue([guide("one-star", ["A16123"])])
    await updateSizeGuide("one-star", input(["A16123", "A17859"]))
    expect(repo.updateSizeGuideRecord.mock.calls[0][0]).toBe("one-star")

    repo.findSizeGuideById.mockResolvedValueOnce(null)
    await expect(updateSizeGuide("nada", input(["A1"]))).rejects.toThrow("no existe")
  })

  it("elimina solo guías que existen", async () => {
    repo.findSizeGuideById.mockResolvedValueOnce(guide("g", ["A1"]))
    await deleteSizeGuide("g")
    expect(repo.deleteSizeGuideRecord).toHaveBeenCalledWith("g")

    repo.findSizeGuideById.mockResolvedValueOnce(null)
    await expect(deleteSizeGuide("nada")).rejects.toThrow("no existe")
  })
})
