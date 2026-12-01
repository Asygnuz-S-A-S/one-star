"use server"

import { revalidatePath } from "next/cache"
import { requireSuperAdmin } from "@/server/auth/require-admin"
import {
  updateMetaMarketingSettings,
  updateMetaMessagingSettings,
} from "@/server/services/store-settings.service"
import {
  MetaMarketingInputSchema,
  MetaMessagingInputSchema,
} from "@/server/validators/meta-marketing.validator"

export interface MetaCredentialsActionResult {
  success: boolean
  error?: string
}

function firstIssueMessage(error: unknown, fallback: string): string {
  if (error && typeof error === "object" && "issues" in error) {
    const issues = (error as { issues: Array<{ message: string }> }).issues
    if (issues[0]?.message) return issues[0].message
  }
  return error instanceof Error ? error.message : fallback
}

const text = (formData: FormData, key: string) => String(formData.get(key) ?? "")
const checkbox = (formData: FormData, key: string) => formData.get(key) === "on"

/** Cuenta publicitaria y token de la API de Marketing (inversión). Mismo rol que el píxel. */
export async function updateMetaMarketingAction(
  formData: FormData,
): Promise<MetaCredentialsActionResult> {
  try {
    await requireSuperAdmin()
    const input = MetaMarketingInputSchema.parse({
      adAccountId: text(formData, "adAccountId"),
      accessToken: text(formData, "accessToken"),
      clearAccessToken: checkbox(formData, "clearAccessToken"),
    })
    await updateMetaMarketingSettings(input)
    revalidatePath("/admin/integraciones")
    revalidatePath("/admin/analitica")
    return { success: true }
  } catch (error: unknown) {
    // Solo el mensaje: el error de Zod no incluye el token, pero el FormData sí.
    console.error("[meta-insights] updateMetaMarketingAction:", firstIssueMessage(error, "error"))
    return {
      success: false,
      error: firstIssueMessage(error, "No se pudo guardar la cuenta publicitaria"),
    }
  }
}

/** Credenciales de la API de Conversiones de mensajería (Click-to-WhatsApp). */
export async function updateMetaMessagingAction(
  formData: FormData,
): Promise<MetaCredentialsActionResult> {
  try {
    await requireSuperAdmin()
    const input = MetaMessagingInputSchema.parse({
      datasetId: text(formData, "datasetId"),
      whatsappBusinessId: text(formData, "whatsappBusinessId"),
      accessToken: text(formData, "accessToken"),
      clear: checkbox(formData, "clear"),
    })
    await updateMetaMessagingSettings(input)
    revalidatePath("/admin/integraciones")
    return { success: true }
  } catch (error: unknown) {
    console.error("[meta-capi-wa] updateMetaMessagingAction:", firstIssueMessage(error, "error"))
    return {
      success: false,
      error: firstIssueMessage(error, "No se pudieron guardar las credenciales de WhatsApp"),
    }
  }
}
