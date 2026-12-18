import type { NextRequest } from "next/server"
import { requireAdmin } from "@/server/auth/require-admin"
import {
  PhotoZipBusyError,
  createProductPhotosZip,
} from "@/server/services/product-photo-download.service"
import { consumePublicRateLimit } from "@/server/services/public-rate-limit.service"
import { productPhotoDownloadQuerySchema } from "@/server/validators/product-photo-download.validator"

export const dynamic = "force-dynamic"

/** Cada ZIP de todas las marcas son más de 1.000 fotos de Cloudinary: tope por persona y por hora. */
const PHOTO_ZIP_RATE_LIMIT = { max: 20, windowMs: 60 * 60 * 1_000 }

function tooManyRequests(message: string, retryAfterSeconds: number) {
  return new Response(message, { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } })
}

/**
 * Next atiende HEAD con el GET si no hay uno propio, y nunca lee el cuerpo: se armaría un ZIP
 * que nadie descarga. Aquí HEAD no está permitido.
 */
export function HEAD() {
  return new Response(null, { status: 405, headers: { Allow: "GET" } })
}

/** Descarga en ZIP las fotos de los productos publicados (todas las marcas o `?marca=<id>`). */
export async function GET(request: NextRequest) {
  let session: Awaited<ReturnType<typeof requireAdmin>>
  try {
    session = await requireAdmin("inventory")
  } catch {
    return new Response("No autorizado", { status: 401 })
  }

  const parsed = productPhotoDownloadQuerySchema.safeParse({
    marca: request.nextUrl.searchParams.get("marca") || undefined,
  })
  if (!parsed.success) {
    return new Response("Marca no válida", { status: 400 })
  }

  let download: Awaited<ReturnType<typeof createProductPhotosZip>>
  try {
    download = await createProductPhotosZip({ brandId: parsed.data.marca, signal: request.signal })
  } catch (error) {
    if (error instanceof PhotoZipBusyError) return tooManyRequests(error.message, 60)
    throw error
  }
  if (!download) {
    return new Response("No hay fotos de productos publicados para descargar", { status: 404 })
  }

  // Solo se descuenta una descarga que sí va a salir. Si el limitador falla, no se bloquea al
  // equipo: el tope de ZIP simultáneos sigue protegiendo el servidor.
  const rateLimit = await consumePublicRateLimit("admin-photo-zip", request.headers, {
    ...PHOTO_ZIP_RATE_LIMIT,
    subject: session.user.id,
  }).catch(() => ({ allowed: true as const, retryAfterSeconds: undefined }))
  if (!rateLimit.allowed) {
    await download.stream.cancel()
    return tooManyRequests(
      "Llegaste al límite de descargas de fotos por hora. Intenta más tarde.",
      rateLimit.retryAfterSeconds ?? 60
    )
  }

  return new Response(download.stream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${download.fileName}"`,
      "Cache-Control": "no-store",
    },
  })
}
