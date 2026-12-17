import { createHash, timingSafeEqual } from "node:crypto"
import { revalidatePath } from "next/cache"
import { NextResponse } from "next/server"
import { syncStockFromFile } from "@/server/services/stock-sync.service"
import { stockSyncRequestSchema } from "@/server/validators/stock-sync.validator"

export const dynamic = "force-dynamic"

function secretsMatch(received: string, expected: string): boolean {
  const a = createHash("sha256").update(received).digest()
  const b = createHash("sha256").update(expected).digest()
  return timingSafeEqual(a, b)
}

/**
 * POST /api/integrations/stock-sync
 * Actualiza el stock web con un archivo de SKU + existencias (lo llama la
 * automatización de n8n que lee el archivo del ERP en Drive).
 *
 * Protección: `Authorization: Bearer $STOCK_SYNC_SECRET`. Falla cerrado: sin
 * esa variable responde 503, en cualquier entorno.
 */
export async function POST(request: Request) {
  const secret = process.env.STOCK_SYNC_SECRET
  if (!secret) {
    console.error("[stock-sync] STOCK_SYNC_SECRET no configurada — endpoint deshabilitado")
    return NextResponse.json({ ok: false, error: "Sincronización de stock no configurada" }, { status: 503 })
  }

  const header = request.headers.get("authorization") ?? ""
  const received = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : ""
  if (!received || !secretsMatch(received, secret)) {
    return NextResponse.json({ ok: false, error: "No autorizado" }, { status: 401 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ ok: false, error: "El cuerpo no es JSON válido" }, { status: 400 })
  }

  const parsed = stockSyncRequestSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Datos inválidos", details: parsed.error.issues.slice(0, 20) },
      { status: 400 }
    )
  }

  try {
    const result = await syncStockFromFile(parsed.data)

    if (!result.ok) {
      console.warn(`[stock-sync] Bloqueado (${result.reason}): ${result.message}`)
      return NextResponse.json(result, { status: 409 })
    }

    if (!result.dryRun && result.updated > 0) {
      revalidatePath("/admin/productos")
      revalidatePath("/productos")
    }

    console.info(
      `[stock-sync] ${result.dryRun ? "Simulación" : "Aplicado"}: ${result.updated} tallas cambian, ` +
        `${result.unchanged} iguales, ${result.notFoundCount} SKU sin cruzar` +
        (parsed.data.source ? ` (fuente: ${parsed.data.source.replace(/[^\w .:()-]/g, "?")})` : "")
    )
    return NextResponse.json(result)
  } catch (error) {
    console.error("[stock-sync] Error aplicando el archivo:", error)
    return NextResponse.json({ ok: false, error: "Error interno aplicando el stock" }, { status: 500 })
  }
}
