"use server"

import { revalidatePath } from "next/cache"
import { requireAdmin } from "@/server/auth/require-admin"
import {
  previewProductImport,
  applyProductImport,
  validateImportFile,
  type ProductImportPreview,
  type ProductImportApplyResult,
  type TextUpdateMode,
} from "@/server/services/product-import.service"
import { setPhysicalStoreStock } from "@/server/services/store-inventory.service"
import {
  listPhotoDownloadBrands,
  type PhotoBrandOption,
} from "@/server/services/product-photo-download.service"

export interface ImportActionResult<T> {
  success: boolean
  data?: T
  error?: string
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Error inesperado al procesar el archivo."
}

export async function previewProductImportAction(
  formData: FormData
): Promise<ImportActionResult<ProductImportPreview>> {
  try {
    await requireAdmin("inventory")
    const file = formData.get("file")
    if (!file || !(file instanceof File)) {
      return { success: false, error: "No se recibió ningún archivo." }
    }
    validateImportFile(file)
    const onlyReadyRows = formData.get("onlyReadyRows") === "true"
    const textUpdateMode =
      (formData.get("textUpdateMode") as TextUpdateMode) === "overwrite"
        ? "overwrite"
        : "fill_empty"
    const buffer = await file.arrayBuffer()
    const preview = await previewProductImport(buffer, { onlyReadyRows, textUpdateMode })
    return { success: true, data: preview }
  } catch (error: unknown) {
    return { success: false, error: getErrorMessage(error) }
  }
}

export async function applyProductImportAction(
  formData: FormData
): Promise<ImportActionResult<ProductImportApplyResult>> {
  try {
    await requireAdmin("inventory")
    const file = formData.get("file")
    const fingerprint = formData.get("fingerprint")
    if (!file || !(file instanceof File)) {
      return { success: false, error: "No se recibió ningún archivo." }
    }
    validateImportFile(file)
    if (typeof fingerprint !== "string" || fingerprint.length === 0) {
      return { success: false, error: "Falta la vista previa — vuelve a subir el archivo." }
    }
    const onlyReadyRows = formData.get("onlyReadyRows") === "true"
    const textUpdateMode =
      (formData.get("textUpdateMode") as TextUpdateMode) === "overwrite"
        ? "overwrite"
        : "fill_empty"
    const buffer = await file.arrayBuffer()
    const result = await applyProductImport(buffer, fingerprint, { onlyReadyRows, textUpdateMode })

    revalidatePath("/admin/productos")
    revalidatePath("/productos")

    return { success: true, data: result }
  } catch (error: unknown) {
    return { success: false, error: getErrorMessage(error) }
  }
}

/**
 * Copia a cada tienda física el stock web de cada talla (para "recoger en tienda").
 * No toca el stock web ni el general.
 */
export async function copyWebStockToStoresAction(): Promise<
  ImportActionResult<{ tiendas: number; variantes: number }>
> {
  try {
    await requireAdmin("inventory")
    const result = await setPhysicalStoreStock({ copiarStockWeb: true })
    revalidatePath("/", "layout")
    return { success: true, data: { tiendas: result.tiendas, variantes: result.variantes } }
  } catch (error: unknown) {
    return { success: false, error: getErrorMessage(error) }
  }
}

/** Marcas con fotos publicadas, para el selector de «Descargar fotos (.zip)». */
export async function getPhotoDownloadBrandsAction(): Promise<ImportActionResult<PhotoBrandOption[]>> {
  try {
    await requireAdmin("inventory")
    return { success: true, data: await listPhotoDownloadBrands() }
  } catch (error: unknown) {
    return { success: false, error: getErrorMessage(error) }
  }
}
