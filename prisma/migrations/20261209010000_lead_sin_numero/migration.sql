-- Desde nov. 2026 WhatsApp puede mandar clientes sin número de teléfono, solo con su ID de usuario
-- con alcance de negocio (BSUID, "CO.123…"). El lead se identifica por teléfono o por ese ID.
-- Expansión compatible: la versión anterior sigue escribiendo siempre waPhone.
ALTER TABLE "Lead" ALTER COLUMN "waPhone" DROP NOT NULL;
ALTER TABLE "Lead" ADD COLUMN "waUserId" TEXT;
CREATE UNIQUE INDEX "Lead_waUserId_key" ON "Lead"("waUserId");
