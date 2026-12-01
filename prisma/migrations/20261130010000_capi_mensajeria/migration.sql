-- API de Conversiones para mensajería: las ventas que nacen en un anuncio de
-- Click-to-WhatsApp no se reportan al píxel sino al dataset de la cuenta de
-- WhatsApp Business, con otro token y otros permisos. Credenciales aparte.
ALTER TABLE "StoreSettings" ADD COLUMN "metaWhatsappDatasetId" TEXT;
ALTER TABLE "StoreSettings" ADD COLUMN "metaWhatsappBusinessId" TEXT;
ALTER TABLE "StoreSettings" ADD COLUMN "metaMessagingToken" TEXT;

-- Guarda de deduplicación propia: Meta no deduplica los eventos de mensajería.
ALTER TABLE "Order" ADD COLUMN "metaMessagingEventAt" TIMESTAMP(3);
