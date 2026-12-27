-- Reservas sin respaldo: unidades apartadas por pedidos sin pagar que la última carga de stock
-- (Mekano, Excel o ERP) dijo que ya no existen. Al liberar la reserva no vuelven a la venta.
-- Solo agrega una columna con valor por defecto 0: los pedidos existentes se comportan igual que hoy.
ALTER TABLE "OrderItem" ADD COLUMN "unbackedQuantity" INTEGER NOT NULL DEFAULT 0;
