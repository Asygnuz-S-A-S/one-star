import { requireAdmin } from "@/server/auth/require-admin"
import { exportCatalogWorkbook } from "@/server/services/catalog-export.service"

export const dynamic = "force-dynamic"

/** Descarga el catálogo actual (todas las tallas, stock web y stock por tienda) en Excel. */
export async function GET() {
  try {
    await requireAdmin("inventory")
  } catch {
    return new Response("No autorizado", { status: 401 })
  }

  const file = await exportCatalogWorkbook()
  const date = new Date().toISOString().slice(0, 10)
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="catalogo-one-star-${date}.xlsx"`,
      "Cache-Control": "no-store",
    },
  })
}
