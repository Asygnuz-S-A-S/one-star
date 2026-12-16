import { afterEach, describe, expect, it, vi } from "vitest"
import { EMAIL_LOGO_PATH, orderConfirmationEmail } from "../templates"

const order = { name: "Laura Gómez", orderId: "cmorder0000abcd1234", items: [{ productName: "HOKA", quantity: 1, unitPrice: 100000 }], total: 100000 }

describe("logo en la cabecera de los correos", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("muestra el logo PNG con la URL absoluta del sitio", () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://tiendaonestar.com/")
    const { html } = orderConfirmationEmail(order)
    expect(html).toContain(`<img src="https://tiendaonestar.com${EMAIL_LOGO_PATH}"`)
    expect(html).toContain('alt="One Star"')
    expect(EMAIL_LOGO_PATH.endsWith(".png")).toBe(true)
  })

  it("usa NEXT_PUBLIC_APP_URL si no hay BETTER_AUTH_URL", () => {
    vi.stubEnv("BETTER_AUTH_URL", "")
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://tiendaonestar.com")
    const { html } = orderConfirmationEmail(order)
    expect(html).toContain(`src="https://tiendaonestar.com${EMAIL_LOGO_PATH}"`)
  })

  it("sin URL del sitio deja el nombre en texto (nunca una imagen rota)", () => {
    vi.stubEnv("BETTER_AUTH_URL", "")
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "")
    const { html } = orderConfirmationEmail(order)
    expect(html).not.toContain("<img")
    expect(html).toContain("ONE STAR")
  })
})
