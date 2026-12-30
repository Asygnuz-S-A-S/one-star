-- Guías de tallas por referencia: unas referencias calzan distinto al resto de su marca y
-- necesitan su propia tabla. Solo crea una tabla nueva: no toca datos existentes.
CREATE TABLE "SizeGuide" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "brandId" TEXT,
    "imageUrl" TEXT NOT NULL,
    "chartText" TEXT,
    "note" TEXT,
    "references" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SizeGuide_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SizeGuide_brandId_idx" ON "SizeGuide"("brandId");

ALTER TABLE "SizeGuide" ADD CONSTRAINT "SizeGuide_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE SET NULL ON UPDATE CASCADE;
