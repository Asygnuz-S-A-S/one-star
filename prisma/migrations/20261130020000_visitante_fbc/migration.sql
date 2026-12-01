-- Respaldo del `fbc` cuando un bloqueador de anuncios tumba el píxel: se arma en
-- el servidor desde el `fbclid` del anuncio. No es de primer toque — Meta solo
-- empareja dentro de los 7 días siguientes al clic, así que se reemplaza cuando
-- llega un `fbclid` distinto, mientras los UTM sí conservan el primer toque.
ALTER TABLE "WebVisitor" ADD COLUMN "metaFbc" TEXT;
