import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { MetaMarketingInputSchema, MetaMessagingInputSchema } from "../meta-marketing.validator"

describe("MetaMarketingInputSchema", () => {
  it("acepta el id con o sin act_ y lo guarda solo con dígitos", () => {
    const conPrefijo = MetaMarketingInputSchema.parse({
      adAccountId: " act_987654321 ",
      accessToken: " EAAG-token ",
      clearAccessToken: false,
    })
    const sinPrefijo = MetaMarketingInputSchema.parse({ adAccountId: "987654321", accessToken: "" })

    expect(conPrefijo).toEqual({
      adAccountId: "987654321",
      accessToken: "EAAG-token",
      clearAccessToken: false,
    })
    expect(sinPrefijo).toEqual({ adAccountId: "987654321", accessToken: null, clearAccessToken: false })
  })

  it("vacío quita la cuenta", () => {
    expect(MetaMarketingInputSchema.parse({ adAccountId: "", accessToken: "" }).adAccountId).toBeNull()
  })

  it("rechaza ids con letras y tokens con espacios", () => {
    const id = MetaMarketingInputSchema.safeParse({ adAccountId: "act_12ab45", accessToken: "" })
    const token = MetaMarketingInputSchema.safeParse({ adAccountId: "", accessToken: "EAAG token" })

    expect(id.success).toBe(false)
    expect(id.error?.issues[0].message).toContain("solo lleva números")
    expect(token.success).toBe(false)
    expect(token.error?.issues[0].message).toContain("no lleva espacios")
  })
})

describe("MetaMessagingInputSchema", () => {
  it("vacío conserva (null) y los ids son numéricos", () => {
    expect(
      MetaMessagingInputSchema.parse({
        datasetId: "555000111222",
        whatsappBusinessId: "",
        accessToken: "",
      }),
    ).toEqual({ datasetId: "555000111222", whatsappBusinessId: null, accessToken: null, clear: false })

    expect(
      MetaMessagingInputSchema.safeParse({ datasetId: "abc", whatsappBusinessId: "", accessToken: "" })
        .success,
    ).toBe(false)
  })
})
