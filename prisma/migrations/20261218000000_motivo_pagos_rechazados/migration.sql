-- Medición de pagos rechazados: motivo de la pasarela y pagos que requieren revisión a mano.
-- Solo agrega columnas opcionales y un índice: los pedidos existentes quedan igual.
ALTER TABLE "Order" ADD COLUMN "paymentStatusReason" TEXT;
ALTER TABLE "Order" ADD COLUMN "paymentReviewReason" TEXT;
ALTER TABLE "Order" ADD COLUMN "paymentReviewAt" TIMESTAMP(3);

CREATE INDEX "Order_createdAt_paymentMethod_idx" ON "Order"("createdAt", "paymentMethod");
