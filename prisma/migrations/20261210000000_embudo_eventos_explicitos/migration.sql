-- Embudo completo en la analítica propia: eventos explícitos que el navegador
-- manda cuando pasa algo que no cambia la URL (agregar a la bolsa, abrir la
-- pasarela, un error de pago). Solo agrega: valores nuevos al enum y una columna
-- JSON opcional. Las filas existentes no cambian.
ALTER TYPE "WebEventType" ADD VALUE IF NOT EXISTS 'REMOVE_FROM_CART';
ALTER TYPE "WebEventType" ADD VALUE IF NOT EXISTS 'BEGIN_CHECKOUT';
ALTER TYPE "WebEventType" ADD VALUE IF NOT EXISTS 'ORDER_CREATED';
ALTER TYPE "WebEventType" ADD VALUE IF NOT EXISTS 'PAYMENT_OPENED';
ALTER TYPE "WebEventType" ADD VALUE IF NOT EXISTS 'PAYMENT_ERROR';
ALTER TYPE "WebEventType" ADD VALUE IF NOT EXISTS 'PAYMENT_RETURNED';

-- Detalle del evento (talla, precio, cantidad, id del pedido, motivo, estado).
ALTER TABLE "WebEvent" ADD COLUMN "data" JSONB;
