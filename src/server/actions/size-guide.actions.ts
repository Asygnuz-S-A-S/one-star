"use server"

import { revalidatePath } from "next/cache"
import { requireAdmin } from "@/server/auth/require-admin"
import { sizeGuideInputSchema } from "@/server/validators/size-guide.validator"
import { createSizeGuide, deleteSizeGuide, updateSizeGuide } from "@/server/services/size-guide.service"

interface ActionResult {
  success: boolean
  error?: string
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Error desconocido."
}

function parseForm(formData: FormData) {
  return sizeGuideInputSchema.safeParse({
    name: formData.get("name"),
    brandId: formData.get("brandId"),
    imageUrl: formData.get("imageUrl"),
    chartText: formData.get("chartText"),
    note: formData.get("note"),
    references: String(formData.get("references") ?? ""),
    isActive: formData.get("isActive") !== "false",
  })
}

/** La guía cambia lo que ven las fichas de producto: se revalida el admin y el catálogo. */
function revalidateSizeGuideSurfaces(): void {
  revalidatePath("/admin/guias-tallas")
  revalidatePath("/productos", "layout")
}

export async function createSizeGuideAction(formData: FormData): Promise<ActionResult> {
  try {
    await requireAdmin("inventory")
    const parsed = parseForm(formData)
    if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos." }
    await createSizeGuide(parsed.data)
    revalidateSizeGuideSurfaces()
    return { success: true }
  } catch (error) {
    return { success: false, error: errorMessage(error) }
  }
}

export async function updateSizeGuideAction(id: string, formData: FormData): Promise<ActionResult> {
  try {
    await requireAdmin("inventory")
    const parsed = parseForm(formData)
    if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos." }
    await updateSizeGuide(id, parsed.data)
    revalidateSizeGuideSurfaces()
    return { success: true }
  } catch (error) {
    return { success: false, error: errorMessage(error) }
  }
}

export async function deleteSizeGuideAction(id: string): Promise<ActionResult> {
  try {
    await requireAdmin("inventory")
    await deleteSizeGuide(id)
    revalidateSizeGuideSurfaces()
    return { success: true }
  } catch (error) {
    return { success: false, error: errorMessage(error) }
  }
}
