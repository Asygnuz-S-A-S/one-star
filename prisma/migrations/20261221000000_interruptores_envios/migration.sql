-- Interruptores para encender y apagar el envío estándar y el express desde el admin.
-- Solo agrega columnas con valor por defecto true: el checkout sigue igual hasta que alguien apague uno.
ALTER TABLE "StoreSettings" ADD COLUMN "shippingStandardEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "StoreSettings" ADD COLUMN "shippingExpressEnabled" BOOLEAN NOT NULL DEFAULT true;
