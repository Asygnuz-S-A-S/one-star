import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
const { assistantLeadUpsertSchema, waUserIdSchema } = await import("../lead.validator")

describe("assistantLeadUpsertSchema con clientes sin número", () => {
  it("acepta solo el ID de usuario de WhatsApp", () => {
    const parsed = assistantLeadUpsertSchema.safeParse({ waUserId: "CO.1234567890123456", name: "Elk" })
    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect(parsed.data.waUserId).toBe("CO.1234567890123456")
      expect(parsed.data.waPhone).toBeUndefined()
    }
  })

  it("acepta teléfono y ID juntos", () => {
    const parsed = assistantLeadUpsertSchema.safeParse({ waPhone: "+57 300 123 4567", waUserId: "CO.AAAA1111" })
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.waPhone).toBe("573001234567")
  })

  it("rechaza cuando no viene ninguno de los dos", () => {
    expect(assistantLeadUpsertSchema.safeParse({ name: "Sin datos" }).success).toBe(false)
  })

  it("rechaza IDs que no tienen el formato de WhatsApp", () => {
    expect(waUserIdSchema.safeParse("CO.123").success).toBe(false)
    expect(waUserIdSchema.safeParse("573001234567").success).toBe(false)
    expect(waUserIdSchema.safeParse("CO.12345<script>").success).toBe(false)
  })
})
