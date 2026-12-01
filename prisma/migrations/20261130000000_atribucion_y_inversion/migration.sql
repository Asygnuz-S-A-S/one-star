-- Atribución de pauta: congela en el pedido de dónde venía la persona al comprar
-- y guarda los identificadores del clic de Meta, que el webhook de pago no puede
-- leer (corre sin navegador). Todo aditivo y opcional: los pedidos viejos quedan
-- en NULL y nada del flujo actual cambia de comportamiento.
ALTER TABLE "Order" ADD COLUMN "attributionUtmId" TEXT;
ALTER TABLE "Order" ADD COLUMN "attributionUtmSource" TEXT;
ALTER TABLE "Order" ADD COLUMN "attributionUtmMedium" TEXT;
ALTER TABLE "Order" ADD COLUMN "attributionUtmCampaign" TEXT;
ALTER TABLE "Order" ADD COLUMN "attributionUtmContent" TEXT;
ALTER TABLE "Order" ADD COLUMN "attributionUtmTerm" TEXT;
ALTER TABLE "Order" ADD COLUMN "webVisitorId" TEXT;
ALTER TABLE "Order" ADD COLUMN "metaFbc" TEXT;
ALTER TABLE "Order" ADD COLUMN "metaFbp" TEXT;
ALTER TABLE "Order" ADD COLUMN "metaUserAgent" TEXT;

CREATE INDEX "Order_attributionUtmId_idx" ON "Order"("attributionUtmId");
CREATE INDEX "Order_webVisitorId_idx" ON "Order"("webVisitorId");

-- Id de campaña del anuncio en el visitante. Los nombres de campaña se reescriben
-- en el administrador de anuncios; el id no, así que es la llave del cruce.
ALTER TABLE "WebVisitor" ADD COLUMN "utmId" TEXT;
CREATE INDEX "WebVisitor_utmId_idx" ON "WebVisitor"("utmId");

-- Credenciales de la API de Marketing (inversión). Secretos: solo los lee el servidor.
ALTER TABLE "StoreSettings" ADD COLUMN "metaAdAccountId" TEXT;
ALTER TABLE "StoreSettings" ADD COLUMN "metaMarketingToken" TEXT;

-- Inversión diaria por campaña, como la reporta Meta. La llave única permite
-- re-sincronizar los últimos días (Meta reajusta hasta ~72 h) sobrescribiendo
-- en vez de sumando, así que volver a correr la sincronización no duplica gasto.
CREATE TABLE "AdSpendDaily" (
    "id" TEXT NOT NULL,
    "adAccountId" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "campaignName" TEXT,
    "date" DATE NOT NULL,
    "spend" DECIMAL(12,2) NOT NULL,
    "impressions" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdSpendDaily_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AdSpendDaily_adAccountId_campaignId_date_key" ON "AdSpendDaily"("adAccountId", "campaignId", "date");
CREATE INDEX "AdSpendDaily_date_idx" ON "AdSpendDaily"("date");
CREATE INDEX "AdSpendDaily_campaignId_idx" ON "AdSpendDaily"("campaignId");
