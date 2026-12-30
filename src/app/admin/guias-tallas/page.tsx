import { getAdminSession } from "@/server/auth/require-admin"
import { getAllBrands } from "@/server/services/brand.service"
import { getSizeGuidesForAdmin } from "@/server/services/size-guide.service"
import SizeGuideManager from "@/components/admin/SizeGuideManager"

export const dynamic = "force-dynamic"

export const metadata = {
  title: "Guías de tallas | Admin One Star",
}

export default async function GuiasTallasPage() {
  const session = await getAdminSession()
  if (!session) {
    return <div className="p-8 text-gray-600">No autorizado.</div>
  }

  const [guides, brands] = await Promise.all([getSizeGuidesForAdmin(), getAllBrands()])
  return (
    <div className="p-6 md:p-8">
      <h1 className="mb-6 font-['Barlow',sans-serif] text-2xl font-bold text-[#1C1C1C]">Guías de tallas por referencia</h1>
      <SizeGuideManager guides={guides} brands={brands.map((b) => ({ id: b.id, name: b.name }))} />
    </div>
  )
}
