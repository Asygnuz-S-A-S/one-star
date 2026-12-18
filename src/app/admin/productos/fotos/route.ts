import type { NextRequest } from "next/server"
import { requireAdmin } from "@/server/auth/require-admin"
import { createProductPhotosZip } from "@/server/services/product-photo-download.service"
import { productPhotoDownloadQuerySchema } from "@/server/validators/product-photo-download.validator"

export const dynamic = "force-dynamic"

/** Descarga en ZIP las fotos de los productos publicados (todas las marcas o `?marca=<id>`). */
export async function GET(request: NextRequest) {
  try {
    await requireAdmin("inventory")
  } catch {
    return new Response("No autorizado", { status: 401 })
  }

  const parsed = productPhotoDownloadQuerySchema.safeParse({
    marca: request.nextUrl.searchParams.get("marca") || undefined,
  })
  if (!parsed.success) {
    return new Response("Marca no válida", { status: 400 })
  }

  const download = await createProductPhotosZip(parsed.data.marca)
  if (!download) {
    return new Response("No hay fotos de productos publicados para descargar", { status: 404 })
  }

  return new Response(download.stream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${download.fileName}"`,
      "Cache-Control": "no-store",
    },
  })
}
