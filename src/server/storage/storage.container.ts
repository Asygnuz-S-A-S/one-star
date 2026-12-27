import "server-only"
import { IStorageAdapter } from "./ports/storage.port"
import { CloudinaryAdapter } from "./adapters/cloudinary.adapter"
import { CloudflareAdapter } from "./adapters/cloudflare.adapter"

let storageAdapterInstance: IStorageAdapter | null = null

/**
 * Factory para obtener el adaptador de Storage correspondiente.
 *
 * STORAGE_PROVIDER="cloudflare" sube al Worker `fotos-onestar` (R2). "cloudinary" (por defecto,
 * por compatibilidad) quedó sin servicio en dic. 2026: la cuenta se deshabilitó.
 */
export function getStorageAdapter(): IStorageAdapter {
  if (storageAdapterInstance) {
    return storageAdapterInstance
  }

  const provider = process.env.STORAGE_PROVIDER || (process.env.FOTOS_BASE_URL ? "cloudflare" : "cloudinary")

  switch (provider.toLowerCase()) {
    case "cloudinary":
      storageAdapterInstance = new CloudinaryAdapter()
      break
    case "cloudflare":
      storageAdapterInstance = new CloudflareAdapter()
      break
    case "firebase":
      // A futuro: storageAdapterInstance = new FirebaseAdapter()
      throw new Error("El adaptador de Firebase Storage aún no está implementado.")
    case "aws":
      // A futuro: storageAdapterInstance = new AwsS3Adapter()
      throw new Error("El adaptador de AWS S3 aún no está implementado.")
    default:
      throw new Error(`Proveedor de storage no soportado: ${provider}`)
  }

  return storageAdapterInstance
}
