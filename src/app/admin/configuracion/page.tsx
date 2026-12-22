import { requireSuperAdmin } from "@/server/auth/require-admin"
import { getStoreSettings } from "@/server/services/store-settings.service"
import { getPaymentGatewaysForAdmin } from "@/server/services/payment-gateways.service"
import { getShippingMethodsForAdmin } from "@/server/services/shipping-methods.service"
import StoreInfoForm from "@/components/admin/StoreInfoForm"
import PaymentGatewaysForm from "@/components/admin/PaymentGatewaysForm"
import ShippingMethodsForm from "@/components/admin/ShippingMethodsForm"

export const dynamic = "force-dynamic"

export default async function ConfiguracionPage() {
  await requireSuperAdmin()
  const [settings, gateways, shippingMethods] = await Promise.all([
    getStoreSettings(),
    getPaymentGatewaysForAdmin(),
    getShippingMethodsForAdmin(),
  ])

  return (
    <div className="p-6 md:p-8 max-w-2xl mx-auto">
      <h1 className="font-['Barlow',sans-serif] text-2xl font-bold text-[#1C1C1C] mb-6">
        Configuración
      </h1>
      <div className="space-y-8">
        <PaymentGatewaysForm gateways={gateways} />
        <ShippingMethodsForm methods={shippingMethods} />
        <StoreInfoForm settings={settings} />
      </div>
    </div>
  )
}
