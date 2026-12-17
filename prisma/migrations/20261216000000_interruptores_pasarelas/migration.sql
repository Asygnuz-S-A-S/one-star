-- Interruptores para encender y apagar cada pasarela de pago desde el admin.
-- Solo agrega columnas con valor por defecto true: el checkout sigue igual hasta que alguien apague una.
ALTER TABLE "StoreSettings" ADD COLUMN "paymentEpaycoEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "StoreSettings" ADD COLUMN "paymentMercadoPagoEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "StoreSettings" ADD COLUMN "paymentAddiEnabled" BOOLEAN NOT NULL DEFAULT true;
