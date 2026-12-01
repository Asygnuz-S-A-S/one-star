"use server"

import { revalidatePath } from "next/cache"
import { UnauthorizedError, requireSuperAdmin } from "@/server/auth/require-admin"
import { syncAdSpend, type AdSpendSyncResult } from "@/server/services/ad-spend.service"

export interface SyncAdSpendActionResult {
  success: boolean
  message: string
}

const numero = new Intl.NumberFormat("es-CO")

function describeFailure(result: Extract<AdSpendSyncResult, { ok: false }>): string {
  switch (result.reason) {
    case "not-configured":
      return "Falta el ID de la cuenta publicitaria o el token de Meta (Integraciones → Marketing)."
    case "http-error":
      return `Meta rechazó la consulta. ${result.detail ?? ""}`.trim()
    case "request-failed":
      return `No se pudo conectar con Meta. ${result.detail ?? ""}`.trim()
    case "invalid-range":
      return "El rango de fechas de la sincronización no es válido."
    case "invalid-response":
      return `Meta respondió algo inesperado. ${result.detail ?? ""}`.trim()
  }
}

function describeSuccess(result: Extract<AdSpendSyncResult, { ok: true }>): string {
  const parts = [
    `Inversión sincronizada del ${result.since} al ${result.until}: ${numero.format(result.campaigns)} campañas, ${numero.format(result.rows)} días-campaña.`,
  ]
  if (result.currencies.length > 0) parts.push(`Moneda de la cuenta: ${result.currencies.join(", ")}.`)
  if (result.truncated) parts.push("Meta devolvió más páginas de las esperadas: quedó incompleta.")
  if (result.skipped > 0) parts.push(`${numero.format(result.skipped)} filas de Meta venían incompletas y se omitieron.`)
  return parts.join(" ")
}

/** Botón «Sincronizar inversión». Mismo rol que la configuración de Meta. */
export async function syncAdSpendAction(): Promise<SyncAdSpendActionResult> {
  try {
    await requireSuperAdmin()
    const result = await syncAdSpend()
    if (!result.ok) return { success: false, message: describeFailure(result) }
    revalidatePath("/admin/analitica")
    return { success: true, message: describeSuccess(result) }
  } catch (error: unknown) {
    console.error("[meta-insights] syncAdSpendAction:", error)
    return {
      success: false,
      message:
        error instanceof UnauthorizedError
          ? error.message
          : "No se pudo guardar la inversión. Revisa el registro del servidor ([meta-insights]).",
    }
  }
}
