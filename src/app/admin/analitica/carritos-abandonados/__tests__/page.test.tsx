import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * Carritos abandonados muestra nombre y teléfono de clientes: solo Super Admin.
 * Se prueba con el `requireAdmin` real (sesión y rol simulados) para que un
 * cambio a `requireAdmin("sales")` o quitar la verificación haga fallar esto.
 */

vi.mock("server-only", () => ({}))
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }))

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  resolveActiveAdminRole: vi.fn(),
  getCheckoutRecoveryReport: vi.fn(),
}))

vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}))

vi.mock("@/server/services/admin-role.service", () => ({
  resolveActiveAdminRole: mocks.resolveActiveAdminRole,
}))

vi.mock("@/server/services/checkout-recovery.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/checkout-recovery.service")>()
  return { ...actual, getCheckoutRecoveryReport: mocks.getCheckoutRecoveryReport }
})

import CarritosAbandonadosPage from "../page"
import { UnauthorizedError } from "@/server/auth/require-admin"
import { canAccessAdminPath } from "@/lib/admin-access"

const PATH = "/admin/analitica/carritos-abandonados"

function adminSession(role: string) {
  mocks.getSession.mockResolvedValue({
    session: { id: "sess_1", userId: "adm_1" },
    user: { id: "adm_1", email: "admin@onestar.com.co", userType: "admin", adminRole: role },
  })
  mocks.resolveActiveAdminRole.mockResolvedValue(role)
}

function render(dias?: string) {
  return CarritosAbandonadosPage({ searchParams: Promise.resolve(dias ? { dias } : {}) })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getCheckoutRecoveryReport.mockResolvedValue({
    days: 7,
    orders: [],
    total: 0,
    checkoutWithoutOrder: [],
  })
})

describe("Carritos abandonados — acceso", () => {
  it.each(["INVENTORY_OPERATOR", "SALES_OPERATOR"])(
    "%s no entra: la página lanza antes de leer datos de clientes",
    async (role) => {
      adminSession(role)

      await expect(render()).rejects.toBeInstanceOf(UnauthorizedError)
      await expect(render()).rejects.toThrow("Esta acción requiere el rol Super Admin.")
      expect(mocks.getCheckoutRecoveryReport).not.toHaveBeenCalled()
    },
  )

  it("sin sesión de administrador no entra", async () => {
    mocks.getSession.mockResolvedValue(null)

    await expect(render()).rejects.toBeInstanceOf(UnauthorizedError)
    expect(mocks.getCheckoutRecoveryReport).not.toHaveBeenCalled()
  })

  it("una sesión de cliente no entra", async () => {
    mocks.getSession.mockResolvedValue({
      session: { id: "s" },
      user: { id: "u", email: "c@c.com", userType: "customer" },
    })

    await expect(render()).rejects.toBeInstanceOf(UnauthorizedError)
    expect(mocks.getCheckoutRecoveryReport).not.toHaveBeenCalled()
  })

  it("Super Admin entra y se consulta la ventana pedida", async () => {
    adminSession("SUPER_ADMIN")

    const element = await render("30")

    expect(element).toBeTruthy()
    expect(mocks.getCheckoutRecoveryReport).toHaveBeenCalledWith(30)
  })

  it("el proxy tampoco deja pasar a los operadores a esta ruta", () => {
    expect(canAccessAdminPath("SUPER_ADMIN", PATH)).toBe(true)
    expect(canAccessAdminPath("INVENTORY_OPERATOR", PATH)).toBe(false)
    expect(canAccessAdminPath("SALES_OPERATOR", PATH)).toBe(false)
    expect(canAccessAdminPath(null, PATH)).toBe(false)
  })
})
