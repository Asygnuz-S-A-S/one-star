# Arquitectura — One Star E-Commerce

> **Regla para agentes:** Leer este documento ANTES de tocar cualquier archivo de código.
> Refleja decisiones ya tomadas. No proponer cambios de stack sin actualizar este doc.

## Stack Tecnológico

| Capa | Tecnología | Versión |
|---|---|---|
| Framework web | Next.js | 16.2.6 |
| UI Runtime | React | 19.2.4 |
| Lenguaje | TypeScript | 5.x |
| ORM | Prisma | 6.x |
| Base de datos | PostgreSQL | 15+ |
| Autenticación | better-auth | 1.x |
| Estilos | Tailwind CSS | v4 |
| Estado cliente | Zustand | 5.x |
| Validación | Zod | 4.x |
| Tablas admin | TanStack Table | 8.x |
| Animaciones | Motion (framer-motion) | 12.x |
| Gráficas admin | Chart.js + react-chartjs-2 | 4.x |
| Fechas | date-fns | 4.x |
| DnD banners | @atlaskit/pragmatic-drag-and-drop | 1.x |
| Hotkeys admin | hotkeys-js | 4.x |
| Tipografía | Barlow + Montserrat (fontsource) | 5.x |
| Package manager | pnpm | 10.34.5 |
| Containerización | Docker + docker-compose | — |

## Estructura de Carpetas

```
src/
├── app/                          # Next.js App Router
│   ├── (shop)/                   # Grupo de rutas de la tienda pública
│   │   └── layout.tsx            # Layout con Header fijo
│   ├── admin/                    # Panel de administración
│   │   ├── banners/
│   │   ├── clientes/
│   │   │   └── abandonados/
│   │   ├── configuracion/
│   │   ├── cupones/
│   │   ├── pedidos/
│   │   │   └── [id]/
│   │   └── productos/
│   │       ├── [id]/
│   │       └── nuevo/
│   ├── api/                      # Route Handlers
│   │   ├── auth/[...all]/        # better-auth catch-all
│   │   ├── products/
│   │   └── cuenta/pedidos/
│   ├── checkout/
│   │   └── success/
│   ├── cuenta/                   # Perfil del cliente
│   ├── login/
│   ├── registro/
│   ├── productos/[slug]/         # Ficha de producto
│   ├── hombre/ mujer/ ninos/ accesorios/ sale/ lanzamientos/
│   └── carrito/
├── components/
│   ├── cart/                     # CartDrawer
│   ├── checkout/                 # CheckoutStepper, OrderSummary
│   ├── home/                     # HeroBanner, CategoryGrid, FeaturedProducts, …
│   ├── shop/                     # FilterSidebar, ProductGrid, SortBar, …
│   └── ui/                       # ToastContainer y componentes base
├── context/                      # CartContext (React context)
├── hooks/                        # useToast, useAdminHotkeys
├── lib/                          # auth.ts, auth-client.ts, auth-actions.ts, utils.ts, …
├── server/
│   ├── db/prisma.ts              # Singleton de Prisma Client
│   ├── erp/                      # Capa de integración ERP (agnóstica)
│   │   ├── ports/
│   │   │   └── erp.port.ts       # Interfaz IERPAdapter — el único contrato
│   │   ├── adapters/
│   │   │   ├── null.adapter.ts   # Adaptador nulo (dev/test/modo degradado)
│   │   │   ├── alegra.client.ts  # Cliente HTTP de la API de Alegra
│   │   │   └── alegra.adapter.ts # Implementación para Alegra
│   │   ├── erp.container.ts      # Selecciona el adaptador según ERP_PROVIDER
│   │   ├── erp.types.ts          # Tipos compartidos (ERPInvoice, ERPCustomer, …)
│   │   └── index.ts              # Barrel export — punto de entrada único
│   ├── repositories/             # Capa de acceso a datos (patrón Repository)
│   │   ├── admin.repository.ts
│   │   ├── banner.repository.ts
│   │   ├── cart.repository.ts
│   │   ├── category.repository.ts
│   │   ├── coupon.repository.ts
│   │   ├── dashboard.repository.ts
│   │   ├── order.repository.ts
│   │   ├── product.repository.ts
│   │   ├── user.repository.ts
│   │   └── variant.repository.ts
│   ├── services/                 # Lógica de negocio
│   │   ├── admin.service.ts
│   │   ├── banner.service.ts
│   │   ├── cart.service.ts
│   │   ├── category.service.ts
│   │   ├── coupon.service.ts
│   │   ├── dashboard.service.ts
│   │   ├── order.service.ts
│   │   ├── product.service.ts
│   │   ├── user.service.ts
│   │   └── variant.service.ts
│   └── validators/               # Esquemas Zod
│       ├── product.validator.ts
│       └── user.validator.ts
├── store/
│   ├── index.ts                  # Barrel de stores Zustand
│   └── cart.store.ts             # Estado global del carrito
└── types/
    ├── shop.ts
    ├── admin.ts
    └── auth.d.ts
```

## Modelo de Datos (Prisma / PostgreSQL)

### Catálogo
- **Category** → slug único, relación 1:N con Product
- **Product** → precio base, precio de oferta, género (enum), marca, slug, SEO meta, descripción extendida, videoUrl, photosFolderUrl, publicación y disponibilidad por canal; relaciones con ProductImage, Variant, CartItem, OrderItem y cross-sells (M:M auto-relación)
- **ProductImage** → url, alt, position, `color` (nullable), cascade delete
- **Variant** → SKU único, talla (US/CM/EUR), color, stock
- **ProductColorFamily** → agrupación local opcional de varios `Product` que son el mismo modelo en colores distintos

#### Importación de catálogo desde Excel (`/admin/productos/importar`)
- **Estructura y lectura**:
  - Detección automática de la fila de encabezados por nombre (columna "SKU"), tolerando mayúsculas, minúsculas, tildes y alias en español (ej. `NOMBRE DEL PRODUCTO` → `name`, `DESCRIPCIÓN LARGA` / `DESCRIPCIÓN LARGAL` → `extendedDescription`, `EN OFERTA?` → `isOnSale`, `URL FOTOS` → `photosFolderUrl`, `PRODUCTO LISTO` → `readyFlag`).
  - No asume fila fija de notas: los datos arrancan en la fila inmediatamente siguiente a los encabezados, omitiendo solo filas vacías o notas explícitas sin SKU.
- **Formato fila por talla**:
  - Un mismo SKU repetido en varias filas con tallas distintas se interpreta como SKU base y genera variantes `${sku}_${talla}` (ej. `VN0009QC6BT` con tallas 4.5, 5 genera `VN0009QC6BT_4.5`, `VN0009QC6BT_5`). Si el SKU ya contiene guion bajo (`_`), se respeta sin modificar.
  - Normalización de tallas: "7.0" y "7" normalizan a la misma talla "7". Acepta números con medias tallas (.5), sufijos infantiles/juveniles (7I, 12J, 5B), "U", "Única" y tallas en letra para ropa y medias (XS, S, M, L, XL, 2XL… y rangos `S/M`, `L-XL` → `L/XL`).
  - Detección de tallas convertidas en fecha por Excel: si la celda tiene formato `d.m` o es fecha de mes 5 con día entre 1 y 13, se recupera como `${día}.${mes}` (ej. 8 de mayo → "8.5") con advertencia en la vista previa. Cualquier otra fecha se rechaza con error claro.
  - Duplicados reales: mismo SKU y misma talla en dos filas genera error detallando ambas filas (`filas X e Y`).
- **Alias y filtros de negocio**:
  - Alias de marca: tabla configurable en código (`BRAND_ALIASES`) que mapea equivalencias comunes (ej. `ONCLOUD` → `On`, `ACESSORIOS VANS` → `Accesorios Vans`).
  - Marcas omitidas: filas con marcas no catalogables (`BOLSAS DE VENTA`, `BONO`, `FALTA ORGANIZAR ESTA REFERENCIA`) se ignoran sin error y se reportan como omitidas.
  - Alias de género: `NIÑOS`/`NIÑO` → `NINO`, `NIÑA`/`NIÑAS` → `NINA`, `BEBÉ` → `BEBE`.
  - Filtro "PRODUCTO LISTO": opción para importar únicamente filas marcadas como `OK` / `SI` / `LISTO`; las demás se reportan como omitidas (no listas).
- **Imágenes y Drive**:
  - Soporte de hasta 8 imágenes por producto (`image1` a `image8`).
  - La columna `URL FOTOS` enlaza a una carpeta de Drive: se guarda en el campo de referencia `Product.photosFolderUrl` y no se trata como archivo de imagen individual.
  - Si un producto nuevo no tiene fotos individuales cargadas, se crea como no publicado (`isPublished = false`) con advertencia "sin fotos".
- **Seguridad ERP**:
  - Los productos y variantes gestionados por ERP (`erpId != null`) están protegidos cuando `isErpCatalogOwner()` está activo (`ERP_CATALOG_WRITES_ENABLED`): si un SKU del Excel coincide con uno del ERP, la fila se rechaza como error y nunca se sobreescribe.
- **Límite de columnas e inventario por sede física**:
  - `MAX_COLUMNS` se amplió explícitamente de `40` a `60` en `product-import.service.ts` para acomodar las columnas base de la plantilla junto con columnas de inventario por sede física manteniendo la cota contra hojas malformadas o zip bombs.
  - Además del stock web (`STOCK` / `STOCK WEB` → `Variant.stock` + `InventoryLevel` con `storeLocationId = null`), el archivo puede incluir columnas de stock por tienda física existentes y **activas** en `StoreLocation` (`stockCentro`, `stockUnicentro`, `stockFundadores` o encabezados dinámicos `Stock <Sede>`, `Sede <Sede>`, `Tienda <Sede>`, donde `<Sede>` es el nombre normalizado o el `erpId`).
  - Solo esos patrones explícitos mueven inventario: una columna con el nombre suelto de una sede (`Centro`) se ignora como cualquier otra columna desconocida, para que una columna informativa no pise el stock de una tienda ni invalide el archivo.
  - Retrocompatibilidad estricta: archivos sin columnas de sede o con celdas en blanco para una tienda conservan intacto el inventario de esa sede; un `0` explícito sí fija `stock = 0` en esa sede.
  - El stock web (`Variant.stock` y `storeLocationId = null`) nunca se sobreescribe ni se suma con el stock de tiendas físicas.
  - Si una columna explícita de inventario por sede no corresponde a ninguna `StoreLocation` física existente, las filas procesables fallan la validación indicando la sede faltante (el importador Excel nunca crea sedes automáticamente).
- **Exportar el catálogo actual (`GET /admin/productos/exportar`, `requireAdmin("inventory")`)**: botón "Descargar catálogo (.xlsx)" en la página de importar. Una fila por talla con SKU, nombre, marca, categoría, género, precios, talla, color, stock web, una columna `Stock <Sede>` por tienda física activa (en blanco si esa sede no tiene inventario cargado) y `Publicado`. Son los mismos encabezados que lee el importador: se edita y se vuelve a subir; reimportarlo sin cambios no modifica nada.
- **Descargar fotos de producto (`GET /admin/productos/fotos?marca=<brandId>`, `requireAdmin("inventory")`)**: bloque "Fotos de producto" en la página de importar, con selector de marca (`getPhotoDownloadBrandsAction`) y botón "Descargar fotos (.zip)" (deshabilitado mientras cargan las marcas). Trae las fotos de los productos publicados (todas las marcas o una) en carpetas `Marca/<slug> - <nombre>/01.ext`, numeradas por `ProductImage.position` (la 01 es la principal); la extensión sale del `Content-Type` de la foto y los nombres quedan en ASCII. El ZIP se arma en el servidor y sale en streaming sin recomprimir (`product-photo-download.service.ts`, `fflate`), porque la CSP del admin no deja al navegador pedir las fotos a Cloudinary; pide 4 fotos por adelantado y, si quien descarga cancela, aborta las que están en curso. Seguridad y recursos: solo descarga URLs absolutas `https` de los hosts de `NEXT_IMAGE_REMOTE_PATTERNS`, sin puerto ni credenciales, validadas otra vez justo antes de cada `fetch`, sin seguir redirecciones, con 30 s por foto y tope de 15 MB contado mientras se lee (aunque no venga `Content-Length`). Máximo 2 ZIP a la vez por proceso (`PhotoZipBusyError` → 429); el cupo se libera siempre: al terminar, fallar o cancelar, si la persona se va (`request.signal`) o si nadie pide el siguiente pedazo en 60 s (`IDLE_TIMEOUT_MS`, cubre a quien nunca lee la respuesta o se detiene). `HEAD` responde 405 para que Next no lo atienda con el GET y arme un ZIP que nadie lee. 20 descargas por hora por persona (`consumePublicRateLimit`, bucket `admin-photo-zip` → 429, se descuenta solo cuando el ZIP sí sale; si el limitador falla, deja pasar). Las fotos que fallan o no se permiten quedan listadas en `fotos-que-no-se-pudieron-descargar.txt` dentro del ZIP (si ninguna se permite, el ZIP trae solo ese archivo). El nombre del archivo usa la fecha de Colombia. El botón es un enlace sin `download` para que un 429 o un 404 muestren el mensaje del servidor.
- **Copiar stock web a las tiendas**: botón en la misma página (`copyWebStockToStoresAction`, `requireAdmin("inventory")`) y herramienta MCP `fijar_stock_tiendas` con `copiarStockWeb: true`. Deja en cada tienda física activa el `Variant.stock` de cada talla (todos los productos, también los no publicados, sin tarjetas de regalo). Nunca toca el stock web ni `Variant.stock`.

#### Familias de productos por color

Loggro conserva cada color como un producto independiente. `Product.colorFamilyId` permite
relacionar esos registros solo dentro de One Star mediante `ProductColorFamily`, sin mover
variantes ni mezclar SKU, precios, inventario o imágenes. `Product.erpColorFamilyKey` guarda una
clave opaca y namespaced que entrega `IERPAdapter`; el core nunca interpreta códigos Loggro.
`ProductColorFamily.erpColorFamilyKey` solo se completa en familias automáticas, mientras que
`null` identifica familias manuales y les da precedencia.

La sincronización reconcilia una familia únicamente cuando el producto es nuevo o cambia su
clave ERP. Por eso retirar manualmente un producto no se revierte en ejecuciones posteriores con
la misma clave. Cualquier edición explícita convierte la familia en manual; el reconciliador no
la fusiona, completa ni elimina. La operación usa transacción y advisory lock, exige al menos dos
productos con colores reales distintos y nunca modifica variantes, stock, precios, SKU o fotos.

El backfill histórico es independiente de `ERP_CATALOG_WRITES_ENABLED`: primero se ejecuta
`previewErpColorFamilyBackfill()`, se revisan conteos/omisiones y luego se pasa exactamente su
`fingerprint` a `applyErpColorFamilyBackfill(fingerprint)`. Si el catálogo cambió entre ambas
fases, el apply falla sin escribir y obliga a generar otro preview.

El catálogo colapsa los miembros encontrados de una familia en una sola tarjeta después de
aplicar filtros y antes de paginar. Sus miniaturas llevan al `slug` del producto/color real.
La ficha usa la misma relación para navegar entre colores, de modo que tallas, stock y carrito
siempre corresponden únicamente al producto seleccionado.

#### Imágenes por color de variante

`ProductImage.color` vincula cada foto con un color de `Variant.color` (string libre, el mismo
que sincroniza el ERP). `null` significa "imagen general del producto".

En la ficha (`ProductDetail`), al seleccionar un color la galería muestra **las fotos de ese
color más las generales**. Si el color no tiene fotos propias, se muestra la galería completa
en lugar de dejarla vacía. La lógica vive en `src/lib/product-image.ts` (`filterImagesByColor`),
que compara colores ignorando mayúsculas y acentos.

`ProductDetail` es el componente cliente que une `ProductGallery` y `ProductInfo` porque ambos
comparten el color seleccionado; la página `productos/[slug]` sigue siendo Server Component.

#### Imagen predeterminada

`public/placeholder-product.svg` se usa cuando un producto no tiene fotos cargadas.
Se referencia siempre por la constante `PLACEHOLDER_IMAGE_URL` de `src/lib/product-image.ts`
(nunca hardcodear la ruta). Aplica en ficha, galería, tarjetas, carrito, checkout, historial de
pedidos y panel admin.

#### Publicación y disponibilidad por canal

`Product.isPublished` controla si el producto pertenece al catálogo público. Un producto no
publicado no aparece en grids, filtros, búsqueda pública, carruseles, relacionados, API ni ficha
directa, y tampoco puede agregarse a un pedido. El administrador conserva acceso completo y puede
volver a publicarlo.

`availableOnline` y `availableInStores` tienen una semántica distinta: describen en qué canal se
puede comprar un producto publicado. Por ejemplo, `isPublished=true` con `availableOnline=false`
y `availableInStores=true` sigue mostrando la ficha como “solo disponible en tiendas físicas”.
El checkout exige simultáneamente `isPublished=true` y `availableOnline=true`.

El adaptador ERP puede sugerir que un artículo nuevo nazca no publicado. La sincronización
recurrente nunca cambia `isPublished` en productos existentes. Los históricos se corrigen con un
backfill explícito cuya huella incluye `erpId`, nombre, razón y `updatedAt`; la escritura repite
esas condiciones para no sobrescribir una edición administrativa concurrente.

### Usuarios (dual-model)
- **User** (negocio): email, passwordHash, role, datos de perfil completos (cédula, teléfono, fecha nacimiento, marca preferida, género)
- **AuthUser / AuthSession / AuthAccount / AuthVerification** (better-auth): prefijo `Auth*`, mapeados a tablas `ba_*`. Se usa `prismaAdapter` apuntando a estos modelos.
- **AdminUser**: email, passwordHash, AdminRole (SUPER_ADMIN | INVENTORY_OPERATOR)

### Carrito y Pedidos
- **Cart** → 1:1 con User, items con Variant y Product
- **CartItem** → quantity, variant, product
- **Order** → estado logístico (enum `OrderStatus`: PENDING → PAID → SHIPPED → DELIVERED / CANCELLED), estado del pago (enum `PaymentStatus`: PENDING, APPROVED, REJECTED, FAILED, EXPIRED), `paidAt`, `paymentReference` (ref_payco), total, shipping (Json con dirección, método, costo y cupón), items. **Solo cuenta como venta cuando `paymentStatus = APPROVED`**: el pedido se crea PENDING al entrar al checkout de ePayco y pasa a PAID únicamente cuando la pasarela confirma (webhook `x_id_invoice` o consulta por `ref_payco` desde la página de respuesta). Los que nunca reciben notificación vencen pasadas 24 h vía `/api/cron/expire-orders` (`EXPIRED`; el cron es diario, así que en la práctica cierran entre 24 y 48 h); el correo de confirmación y el `Purchase` de Meta se disparan solo al aprobar el pago. **Reserva de stock (15 min):** al crear el pedido, `createOrderReservingStock` descuenta las unidades en la misma transacción con un decremento condicional (`stock >= cantidad`), así dos compradores no pueden llevarse la misma última unidad. El pedido queda con `stockReserved = true` y `stockReservedUntil = ahora + STOCK_RESERVATION_MINUTES` (`src/lib/stock-reservation.ts`). Si a esa hora el pedido sigue sin pago y sin referencia de la pasarela, `releaseExpiredStockReservations` devuelve las unidades. Lo corren el cron interno (cada minuto), `/api/cron/expire-orders` y cada nuevo `placeOrder`. Si hay referencia de pago (PSE o efectivo en curso), la reserva se mantiene hasta que ePayco apruebe o rechace. Al aprobarse el pago, `markOrderPaidWithStock` consume la reserva sin descontar otra vez; un pedido sin reserva (anterior al cambio, o con la reserva ya liberada) descuenta como antes. Cerrar un pedido sin pago (`closeUnpaidOrder`) también devuelve su reserva.
- **Webhook de ePayco (`/api/epayco/webhook`)** → acepta la confirmación como formulario (checkout clásico), JSON con los mismos campos `x_*` (checkout v2 / Davipay; también envueltos en `data`) y multipart; sin `Content-Type` reconoce la forma, y si el cuerpo no trae campos usa los de la URL. Un GET con campos `x_*` se procesa igual (sin ellos responde `{ status: "ok" }`). La firma SHA256 y el control de monto son los mismos para todos los formatos. **La firma no cubre la factura, el estado ni `x_test_request`**, así que `applyWebhookPaymentNotification` (`payment.service.ts`) confirma un pago aprobado con la consulta de ePayco por `ref_payco` y aplica los datos de ePayco: si reporta otra factura, otro estado u otro monto, no marca nada y el webhook responde 409. Si la consulta no responde (pasa en producción), se mantiene firma + monto y se registra «SIN verificación externa», pero una referencia ya guardada en otro pedido, o ya rechazada/fallida en ese pedido, nunca se acepta (`findOrdersByPaymentReference`). Una transacción de pruebas no paga con la tienda en vivo (`NEXT_PUBLIC_EPAYCO_TEST` distinto de `true`). Si no puede leer la factura o la firma falla, registra (`console.error`) el `Content-Type`, el formato y los **nombres** de los campos, más factura y `ref_payco`; nunca valores, firma, llaves ni datos del cliente. `parseEpaycoNotificationBody` (`epayco.service.ts`) hace la lectura.
- **OrderItem** → snapshot de precio, quantity, variante
- **AbandonedCart** → email, cartData (Json), userId opcional, recoveredAt
- **Lead / LeadEvent** → leads captados desde el asistente de WhatsApp (`waPhone` normalizado a dígitos o `null` cuando WhatsApp manda al cliente sin número; `waUserId` = ID de usuario de WhatsApp con alcance de negocio (BSUID, "CO.…"), único, que llega con o sin teléfono. `POST /api/assistant/leads` acepta `waPhone`, `waUserId` o ambos: busca primero por teléfono, luego por ID, y completa el dato que le falte al lead sin quitarle el ID a otro; `name`, `ctwaClid`, `consentAt`, `optedOut`/`optedOutAt`, `shortCode`, `productSlug`, `utmSource`/`utmMedium`/`utmCampaign`/`utmContent`, `stage` con enum `LeadStage`: `NUEVO` → `INTERESADO` → `CARRITO` → `CHECKOUT` → `ABANDONO` → `COMPRO`) y su historial en `LeadEvent`. `Order.leadId` vincula la compra con el lead mediante la cookie firmada `os_lead` (30 días, `httpOnly`, `SameSite=Lax`) o el teléfono del pedido.

### Banners y Cupones
- **Banner** → url, imageUrl, position, isActive, fechas
- **Coupon** → code único, PERCENTAGE | FIXED_AMOUNT, validaciones de fecha y uso

### Programación ERP
- **ErpSyncConfig** → singleton persistente (`id=default`) con activación, intervalo permitido y próximo vencimiento.
- El repositorio reclama un vencimiento con un `UPDATE ... WHERE nextRunAt <= now RETURNING` y adelanta `nextRunAt` antes de consultar el ERP. Así dos procesos no ejecutan el mismo vencimiento y no se mantiene una transacción durante llamadas HTTP.
- Desactivar el automático pone `nextRunAt=null`; la sincronización manual permanece independiente.
- La programación solo puede activarse cuando el `IERPAdapter` efectivo implementa `fetchCatalog`. Si una configuración heredada permanece activa con un adaptador incompatible —incluido el fallback nulo por credenciales ausentes— el scheduler la reconcilia a `enabled=false` y `nextRunAt=null` antes de reclamar el vencimiento. La operación compara el `updatedAt` observado y modifica únicamente esos dos campos: preserva el intervalo y no pisa una edición concurrente posterior; también limpia vencimientos residuales de configuraciones ya inactivas. Esos ticks se omiten con `catalog_sync_unavailable`, sin consultar el ERP ni generar fallos repetitivos.

### Configuración global
- **StoreSettings** → registro único (`id = "default"`): nombre, email y WhatsApp de contacto (Configuración; `whatsapp` es el número del agente y es el ÚNICO que abren los botones de WhatsApp y el que da el chat: los teléfonos de las tiendas físicas solo se muestran en `/tiendas` como llamada, y sin número no hay botón ni respaldo); interruptores de pasarelas de pago; interruptores del envío estándar y el express (`shippingStandardEnabled` / `shippingExpressEnabled`, `true` por defecto, Admin → Configuración → Envíos, `shipping-methods.service.ts`): apagado = el checkout no lo muestra, `placeOrder` rechaza pedidos nuevos con él (`assertShippingMethodAvailable`; no aplica a recoger en tienda ni a pedidos solo de tarjetas de regalo) y el chat de la tienda no lo ofrece; siempre queda al menos uno encendido (los dos apagados en la base se leen como los dos encendidos). El checkout los vuelve a pedir al abrirse (`getCheckoutShippingMethodsAction`) y si un pedido vuelve con `SHIPPING_UNAVAILABLE`, porque el layout de una pestaña abierta no se entera del cambio. Con el estándar apagado la tienda cotiza el express y no anuncia envío gratis: carrito, cajón del carrito, ficha (`useHomeDelivery`), promesas, JSON-LD para Google, `/envios-y-devoluciones` y chat salen de `getHomeDeliveryPromise` / `getAdvertisedFreeThreshold`; `metaPixelId`, `metaPixelEnabled`, `metaTestEventCode` y `metaAccessToken` (solo servidor) para Meta Pixel + API de Conversiones (Integraciones → Marketing)
- **SiteContent** → registro único (`id = "default"`): beneficios generales (`highlights`), preguntas frecuentes globales (`faqs`), promesas de tienda editables (`promises`) y plazo legal de devoluciones (`returnWindowDays`, por defecto 30).

### Ficha de producto y Marcas: conversión y SEO en 3 niveles

- **Resolución jerárquica de contenido (`resolveProductContent`)**:
  - Regla de prioridad: `producto > marca > global > predeterminado`.
  - Beneficios (`highlights`): si el producto tiene lista, se usa esa; si no, la de la marca; si no, la global.
  - Preguntas frecuentes (`faqs`): si el producto tiene lista, se usa esa; si no, la de la marca; si no, la global.
  - Promesas y plazos (`promises` y `returnWindowDays`): definidas a nivel global. Las promesas de envío y plazo de entrega provienen estrictamente de las constantes del sistema (`STANDARD_SHIPPING_THRESHOLD` y `DELIVERY_BUSINESS_DAYS`) para garantizar consistencia con el checkout. Devoluciones, pago seguro y soporte son editables desde `/admin/contenido`.
- **Páginas de marca (`/marcas/[slug]`)**:
  - Hero con logo, banner optimizado, descripción e historia/filosofía (texto plano seguro).
  - Beneficios de marca y catálogo completo con filtros (`ProductGrid` y `FilterSidebar`).
  - Reseñas destacadas de productos de esa marca (`isApproved: true` y `isFeatured: true`).
  - Preguntas frecuentes propias de la marca.
  - SEO propio en `src/lib/seo/brand-seo.ts`: `CollectionPage` con `ItemList`, `Brand`, `BreadcrumbList` y `FAQPage` (sin `aggregateRating` en marca para cumplir directrices de Google y evitar penalizaciones por self-serving reviews).
- **Guía de tallas por marca (`SizeGuideModal`)**:
  - `sizeGuideImageUrl` y `sizeGuideNote` en el modelo `Brand` (administrables desde `/admin/marcas`).
  - La ficha de producto muestra la guía visual específica de la marca (ej. tabla oficial de Converse o Nike) con nota aclaratoria (ej. "calza medio número más grande").
  - Si la marca no tiene imagen personalizada configurada, el modal recurre a la tabla estándar (CM / EU / US / UK).
  - Productos `UNISEX` de una marca con guía general / unisex (`sizeGuideImageUrl`) abren en una pestaña «Unisex» con esa imagen.
- **Guías de tallas por referencia (`SizeGuide`, `/admin/guias-tallas`)**:
  - Para referencias que calzan distinto al resto de su marca (p. ej. «Converse One Star»). Campos: nombre, marca opcional, imagen, tabla en texto para el bot (`chartText`), nota y `references` (códigos de producto; en Converse vale con o sin la «C» final, sin comparar por prefijo).
  - Si el producto está en una guía activa, la ficha muestra solo esa tabla (sin pestañas) y la API del asistente (`/api/assistant/products` y `/api/assistant/stock`) devuelve `sizeGuide { name, chart, note, imageUrl }`.
  - Una referencia no puede estar en dos guías activas. El admin avisa qué referencias no existen en el catálogo.
  - Lógica en `src/lib/size-guide-match.ts` y `src/server/services/size-guide.service.ts`; acciones con `requireAdmin("inventory")`.
  - Accesibilidad completa: rol `dialog`, `aria-modal="true"`, cierre con tecla `Escape` o clic fuera, bloqueo de scroll del `body`, foco retornado al botón disparador y soporte de pinch-zoom móvil (`touch-auto`).
- **Reseñas con moderación y destacadas** (`ProductReview`):
  - `isApproved`: las de clientes entran pendientes; solo las aprobadas se publican y puntúan en el SEO del producto. El admin las aprueba, oculta, edita o elimina en `/admin/resenas`.
  - `isFeatured`: permite marcar testimonios para destacarlos en la página de marca. Al desaprobar u ocultar una reseña, la marca `isFeatured` se apaga automáticamente.
- **SEO de producto** vive en `src/lib/seo/product-seo.ts`: título/descripción, canonical limpio, Open Graph/Twitter y JSON-LD `@graph` con `Product` (oferta, disponibilidad, envío, devoluciones sincronizadas con `returnWindowDays`, `aggregateRating` y `review`), `BreadcrumbList` y `FAQPage` resuelto. El sitemap incluye todas las marcas activas y fotos de productos.
- **Móvil**: `StickyBuyBar` fija precio y botón cuando el botón principal no está a la vista; si falta la talla, la pide en lugar de fallar en silencio.
- **E2E**: `e2e/product-page.spec.ts`, `e2e/admin-resenas.spec.ts`, `e2e/admin-ficha-conversion.spec.ts`, `e2e/admin-contenido.spec.ts` y `e2e/brand-page.spec.ts`.

## Decisiones Arquitectónicas Tomadas

| # | Decisión | Justificación |
|---|---|---|
| 1 | **Patrón Repository + Service** en `src/server/` | Desacopla acceso a datos de la lógica de negocio; facilita tests unitarios mockeando el repositorio |
| 2 | **better-auth con modelos `Auth*` separados** | Evita colisión con el modelo `User` de negocio; permite tener campos de perfil propios sin hackear el esquema de la lib |
| 3 | **Tailwind v4** (PostCSS plugin) | API CSS-first, sin config JS; tokens definidos en CSS custom properties |
| 4 | **App Router de Next.js** con Server Actions | Reduce el boilerplate de API Routes para mutaciones; SSR nativo para catálogo y SEO |
| 5 | **Zustand** para estado del carrito en cliente | Más ligero que Redux; persistencia local con `persist` middleware |
| 6 | **Docker Compose** con servicio Postgres | Entorno local reproducible; mismo Dockerfile para staging/prod |
| 7 | **`server-only`** en módulos de servidor | Previene importar código de servidor en componentes de cliente en build time |
| 8 | **Capa ERP agnóstica (Ports & Adapters)** en `src/server/erp/` | La tienda NO depende de ningún ERP específico. Cambiar de Alegra a otro ERP = solo cambiar `ERP_PROVIDER` en `.env` y crear un adaptador. El core nunca se modifica. Ver `REQUERIMIENTOS.md §D` |
| 9 | **CSP dinámica con nonce por request** | Bloquea scripts no autorizados sin romper Next.js, ePayco, Sentry, mapas ni el preview administrativo |
| 10 | **Control de acceso administrativo fail-closed con resolución de rol en BD y caché de 60s** | Previene que roles inválidos, nulos o no sincronizados otorguen acceso (fail-open); propaga degradaciones y revocaciones de rol en un máximo de 60 segundos tanto en el proxy (Node runtime) como en Server Actions y páginas de servidor (`requireAdmin`, `requireSuperAdmin`). |

### Content Security Policy

`src/proxy.ts` genera un nonce criptográfico distinto para cada request HTML,
lo reenvía como `x-nonce` al render de Next.js y adjunta la misma política a la
respuesta, incluidos los redirects de autenticación. El layout raíz es dinámico
y distribuye el nonce a `next-themes`, al script de checkout de ePayco y al
JSON-LD de producto.

En producción, `script-src` usa nonce y `strict-dynamic`, sin
`'unsafe-inline'` ni `'unsafe-eval'`. Solo desarrollo incorpora
`'unsafe-eval'`, `ws:` y `wss:` para source maps y recarga en caliente.
`style-src 'unsafe-inline'` se conserva porque Motion, Leaflet, `next-themes` y
el constructor visual generan estilos en runtime; esta excepción no habilita
JavaScript inline.

La política permite conexiones únicamente a ePayco, los endpoints de ingestión
de Sentry y Nominatim. Los frames y formularios externos se restringen a
ePayco. Imágenes y medios admiten HTTPS para Cloudinary, los tiles de OpenStreetMap y los recursos
administrables. `object-src 'none'`, `base-uri 'self'` y
`frame-ancestors 'none'` permanecen cerrados; solo `/?preview=true` admite
`frame-ancestors 'self'` para el iframe interno del panel.

Agregar un proveedor de scripts, tracking, conexiones o frames exige actualizar
el inventario en `src/lib/content-security-policy.ts`, sus pruebas y esta
sección. No se deben usar comodines globales ni nonces fijos.

### Control de Acceso Administrativo y Resolución de Rol Fail-Closed

El sistema de roles administrativos (`SUPER_ADMIN` y `INVENTORY_OPERATOR`) sigue un principio estricto de **fail-closed**:

1. **Normalización estricta**: `normalizeAdminRole` en `src/lib/admin-access.ts` devuelve `AdminRole` si coincide exactamente con un rol conocido; ante cualquier otro valor (nulo, indefinido, vacío, errores de tipografía o mayúsculas, o roles nuevos no incorporados), devuelve `null`.
2. **Proxy en Node runtime**: `src/proxy.ts` se ejecuta en el runtime Node.js de Next.js, lo que permite consultar el rol activo del administrador directamente contra `AdminUser.role` a través de `resolveActiveAdminRole`. Para evitar latencia excesiva en cada solicitud, el rol se mantiene en una caché en memoria de proceso por un máximo de 60 segundos (`ADMIN_ROLE_CACHE_TTL_MS = 60000`).
3. **Efecto inmediato de degradaciones/revocaciones**: Al degradar o eliminar a un administrador en la base de datos, el cambio surte efecto en el proxy y en el panel en a lo sumo 60 segundos (o de inmediato si se invalida la caché), sin requerir que el usuario cierre sesión o espere la expiración de su cookie de autenticación.
4. **Respuesta ante rol inválido**: Si un usuario con sesión no tiene un rol válido en la base de datos, `proxy.ts` deniega el acceso redirigiendo a `/admin/login`, borra las cookies de sesión en la respuesta (`better-auth.session_token` y `__Secure-better-auth.session_token`) y revoca el token en base de datos.
5. **Defensa en profundidad en el servidor**: `requireAdmin()` y `requireSuperAdmin()` en `src/server/auth/require-admin.ts` y las páginas dinámicas del panel admin resuelven igualmente el rol activo desde la base de datos mediante `resolveActiveAdminRole`. Si el rol no es válido, lanzan `UnauthorizedError`.
6. **Aprovisionamiento explícito**: `scripts/create-admin.ts` exige la variable `ADMIN_ROLE` de forma obligatoria y sin valor por defecto, validando exhaustivamente que sea un rol conocido.
7. **Conector MCP (Claude)**: `/api/mcp` autentica con un token propio (`McpToken`, solo hash sha256, rol tope, vence a los 90 días, revocable) y ejecuta las MISMAS acciones del admin dentro de un principal (`AsyncLocalStorage`, `src/server/auth/mcp-context.ts`) que `requireAdmin()` usa en lugar de la cookie. Con principal MCP el área `sales` se niega siempre (los agentes de IA no tocan datos de clientes). Lista blanca de herramientas en `src/server/mcp/tools.ts`, bitácora en `McpAuditLog`, límite por token (60 lecturas / 20 escrituras por minuto). Guía: `docs/mcp-admin.md`.

### Correos automáticos y email marketing

- **Correos automáticos:** el catálogo vive en `src/server/email/catalog.ts` (qué correos hay, cuándo salen y cuáles se pueden apagar). En **Admin → Email marketing** se edita el asunto y el texto principal de cada uno (tabla `EmailTemplateSetting`; sin fila = texto del código), se ve la vista previa y se envía una prueba. Los correos de seguridad, legales y de compra son obligatorios: no se pueden apagar. Si la base falla al leer el ajuste, el correo sale con el texto por defecto.
- **Campañas:** se diseñan y envían desde **Broadcasts de Resend**. La tienda solo decide quién puede recibir publicidad: el botón «Sincronizar con Resend» (`marketing.service.ts`) sube a quienes tienen consentimiento (cuenta con `marketingConsentAt`; sin cuenta, una compra con la casilla marcada), con propiedades (`es_club`, `compras`, `total_gastado`, `ultima_compra`, `marcas`) y segmentos (Newsletter, Club, Compradores, Sin compras, Sin compra hace 90+ días, «Marca: X»). Quien deja de aplicar sale del segmento; quien ya no tiene consentimiento queda *unsubscribed*.
- **Bajas en los dos sentidos:** una baja en la tienda (`/baja-publicidad`, Mi cuenta) da de baja el contacto en Resend al instante. Una baja o queja de spam en Resend llega por `POST /api/resend/webhook` (firma svix, fail-closed sin `RESEND_WEBHOOK_SECRET`) y retira el consentimiento en la tienda. La sincronización nunca re-suscribe a alguien dado de baja en Resend.

## Decisiones Arquitectónicas Pendientes

| # | Área | Opciones |
|---|---|---|
| P1 | **Pasarela de pago** | Resuelto: ePayco, Mercado Pago (Checkout Pro sobre la API de Orders) y Addi (cuotas). Cada una se enciende o apaga en Admin → Configuración → Pasarelas de pago (`StoreSettings.paymentEpaycoEnabled` / `paymentMercadoPagoEnabled` / `paymentAddiEnabled`, todas `true` por defecto; `payment-gateways.service.ts`). Apagada = no se ofrece en el checkout, no se muestra el widget de Addi y `start*PaymentAction` rechaza pagos nuevos; no afecta pagos hechos ni webhooks. El servicio no deja guardar sin al menos una pasarela encendida y con credenciales. Ver «Integración con Mercado Pago» |
| P2 | **Carga de imágenes** | ✅ Cloudflare (Worker `fotos-onestar` + R2, desde dic. 2026; antes Cloudinary) — `POST /api/upload` acepta multipart y retorna la URL pública |
| P3 | **Email transaccional** | Resend vs SendGrid vs SMTP propio para confirmaciones de pedido |
| P4 | **ERP concreto a conectar** | Arquitectura agnóstica ya construida. Definir qué ERP usar y activar su adaptador |
| P5 | **WhatsApp Business** | Cloud API Meta vs Twilio; trigger en nuevo pedido |
| P6 | **Schema.org / SEO estructurado** | Implementar `Product` schema en ficha; `BreadcrumbList` en categorías |
| P7 | **Tracking** | Meta Conversions API + GA4; configurar eventos de conversión post-checkout |

## Patrones de Datos

### Server Actions (Next.js)
Las mutaciones se implementan como Server Actions en archivos `actions.ts` dentro de cada ruta de la app. El flujo es:
```
Client Component → Server Action → Service → Repository → Prisma → PostgreSQL
```

### API Routes
Se usan para endpoints que necesitan acceso desde el cliente sin full-page navigation (e.g., `/api/products`, `/api/cuenta/pedidos`).

#### Analítica propia (first-party) — `POST /api/track`
Medición en nuestro dominio y nuestra base, pensada para retargeting. A
diferencia del píxel de Meta, los bloqueadores de anuncios y el iOS de Apple no
la tumban.

- `WebAnalytics` (en el layout) manda cada vista con `navigator.sendBeacon`. El
  navegador solo envía ruta + query: **el tipo de evento lo decide el
  servidor** (`src/lib/analytics/web-events.ts`), así que cambiar la
  clasificación no obliga a tocar cada página.
- Identidad: cookie propia `os_vid` (`httpOnly`, 1 año) + `os_sid` de sesión,
  ambas puestas por el servidor. `WebVisitor.userId` / `leadId` vinculan al
  visitante con la persona real cuando se identifica.
- `WebEvent` guarda tipo, ruta, `categorySlug`, `productSlug`, `brandSlug`,
  término buscado y los filtros aplicados en JSON (talla, color, precio…).
- **Nunca se guarda la IP ni el user-agent completo**, solo una etiqueta gruesa
  de dispositivo. Los ids de catálogo se guardan como slug, sin relación de
  Prisma, para que el histórico sobreviva a que el ERP borre y recree productos.
- Límite de 120 vistas por minuto **por IP**, con `consumePublicRateLimit`
  (respaldado en base, como el resto de rutas públicas). No se limita por la
  cookie del visitante porque la manda el cliente y se puede rotar. Un fallo
  midiendo nunca rompe la navegación: la ruta responde 204 igual.
- Retención: el cron diario (07:30 en `instrumentation-node.ts` y
  `/api/cron/expire-orders`) ejecuta `cleanupOldWebEvents()` usando
  `WEB_ANALYTICS_RETENTION_DAYS` (180 días por defecto) vía
  `deleteWebEventsOlderThan`.

##### Eventos explícitos del embudo
Agregar a la bolsa, abrir la pasarela o un error de pago no cambian la URL, así
que el navegador los manda con nombre: `POST /api/track` con
`{ event, path, data }` (`trackEventSchema`, esquema cerrado por evento: un
campo de más se rechaza con 400). Se guardan en `WebEvent` con su tipo y el
detalle en la columna JSON `WebEvent.data` (migración
`20261210000000_embudo_eventos_explicitos`, solo aditiva).

| Evento | `WebEventType` | Dónde se dispara | `data` |
|---|---|---|---|
| `add_to_cart` | `ADD_TO_CART` | Junto con el `AddToCart` de Meta (`trackMetaEvent(..., { firstParty })`): ficha, comprar ahora, compra rápida, chat, bono de regalo. También el producto que precarga un enlace del asistente de WhatsApp | `productSlug` (también en su columna), `productId`, `size`, `color`, `price`, `quantity`, `source` |
| `remove_from_cart` | `REMOVE_FROM_CART` | `cart.store` (`removeItem` y bajar cantidad): cajón, página del carrito, resumen del checkout. Vaciar la bolsa al pagar no cuenta | igual que arriba, con las unidades quitadas |
| `begin_checkout` | `BEGIN_CHECKOUT` | Junto con `InitiateCheckout`: checkout con productos, una vez por visita | `items`, `value` |
| `order_created` | `ORDER_CREATED` | El formulario del checkout creó el pedido | `orderId`, `total` |
| `payment_opened` | `PAYMENT_OPENED` | `EpaycoButton` tras `handler.open()`; redirección a Addi o a Mercado Pago | `orderId`, `provider` |
| `payment_error` | `PAYMENT_ERROR` | No cargó `checkout.js`, `window.ePayco` no estaba, falta la llave, `open()` lanzó, Addi no aceptó, Mercado Pago no creó el cobro | `orderId`, `provider`, `reason` (lista cerrada), `detail` (mensaje técnico de máx. 120 caracteres, sin correos ni números largos) |
| `payment_returned` | `PAYMENT_RETURNED` | Página de respuesta, con el estado que confirmó el servidor | `status` (`approved`/`pending`/`rejected`/`unknown`), `orderId` |

- **Privacidad y consentimiento:** las mismas reglas que una vista. No llevan
  datos personales, IP ni user-agent completo, y no tocan UTM ni el clic del
  anuncio, así que se registran con o sin consentimiento de cookies (el píxel y
  GTM siguen dependiendo de él). Comparten el límite de 120/min por IP.
- `ADD_TO_CART` ya existía en el enum pero nada lo escribía; `CHECKOUT_START`
  (visita a `/checkout`) y `PURCHASE` (visita a la página de respuesta) se siguen
  guardando por ruta, pero el embudo nuevo no los usa: `PURCHASE` también lo ve
  quien tuvo el pago rechazado.
- «Páginas vistas» del panel solo cuenta los tipos de vista, no los explícitos.

##### Embudo en `/admin/analitica`
`funnel-analytics.service.ts` / `funnel-analytics.repository.ts`. Personas
distintas (visitante `os_vid`) con el paso más lejano al que llegaron en la
ventana: 1 vieron producto · 2 agregaron al carrito · 3 fueron a pagar
(`BEGIN_CHECKOUT`) · 4 crearon pedido · 5 abrieron el pago · 6 compraron.

- Quien llegó a un paso cuenta en los anteriores (quien compró por un enlace de
  WhatsApp sin pasar por la ficha también «vio producto»), así cada caída es real
  y nunca negativa. Un `PAYMENT_ERROR` deja a la persona en el paso 4.
- «Crearon pedido» y «compraron» salen también de `Order`, unido al visitante
  por `Order.webVisitorId = WebVisitor.anonId`: compra = `paymentStatus =
  APPROVED` con `paidAt` en la ventana. Cubre a quien pagó y no volvió a la
  página de respuesta.
- La ventana se recorta a la fecha del primer evento explícito
  (`findFirstFunnelEventAt`) para no comparar pasos medidos con pasos que todavía
  no existían; el panel lo avisa.
- El mismo embudo por `utm_campaign` (con fuente y medio), por `utm_term`
  (conjunto) y por `utm_content` (anuncio), según la UTM de primer toque del
  visitante. Además: productos agregados a la bolsa que esa persona no compró,
  errores de pago por motivo (siempre los últimos 7 días) y el estado con que se
  vuelve de la pasarela.

##### Pagos por pasarela en `/admin/analitica`
`payment-report.service.ts`. Pedidos creados en la ventana agrupados por
`paymentMethod` y `paymentStatus`: pagados, rechazados (`REJECTED` + `FAILED`),
vencidos y pendientes, con la tasa de rechazo de cada pasarela. Debajo, los
motivos de rechazo más frecuentes y los cobros marcados para revisar a mano.

- **Motivo del rechazo (`Order.paymentStatusReason`):** lo guarda
  `applyPaymentNotification` antes de cerrar el pedido o liberar la reserva.
  ePayco manda `x_response_reason_text`, Mercado Pago `status_detail` y Addi su
  estado (`REJECTED`, `DECLINED`, `ABANDONED`…). Máximo 200 caracteres. Los
  pedidos anteriores a la migración `20261218000000_motivo_pagos_rechazados`
  salen como «Sin motivo registrado».
- **Cobros para revisar (`Order.paymentReviewReason` / `paymentReviewAt`):**
  `late_approval` (la pasarela aprobó un pedido ya cancelado) y
  `amount_mismatch` (cobró un monto distinto al total). El primer aviso marca el
  pedido con un `updateMany` condicional (`paymentReviewAt IS NULL`) y solo ese
  envía el correo interno `payment_review_admin` al correo de contacto de la
  empresa; los reintentos de la pasarela no repiten el correo. El detalle del
  pedido muestra el aviso en rojo y el motivo de la pasarela.

##### Carritos abandonados — `/admin/analitica/carritos-abandonados`
Solo Super Admin (`requireAdmin()` sin área, y el proxy la bloquea a los
operadores). `checkout-recovery.service.ts` lista los pedidos sin pago
aprobado (pendientes, rechazados, fallidos, vencidos) de la ventana, hasta 200,
con fecha, nombre, teléfono, productos, total, estado del pago, UTM congeladas
del pedido y un enlace `https://wa.me/57<celular>` con un mensaje corto. Marca
«Ya compró» si la misma persona (teléfono o correo) pagó otro pedido después.
Debajo, sin datos personales: cuántas personas abrieron el checkout con
productos y no crearon pedido, por campaña.

#### Feed de catálogo para Meta — `GET /api/meta/catalogo`
Devuelve el catálogo en RSS 2.0 con el namespace `g:` que Meta espera. Se pega
en Commerce Manager → Catálogo → Fuentes de datos → **Feed programado**.

- Incluye productos `isPublished` + `availableOnline` + con imagen; los agotados
  van declarados como `out of stock` en vez de desaparecer del feed.
- **El `g:id` de cada item es `Product.id`, el mismo valor que el píxel envía en
  `content_ids`.** Si se cambia uno hay que cambiar el otro: si dejan de
  coincidir, Meta no empareja los eventos con el catálogo y los anuncios
  dinámicos dejan de funcionar.
- **Falla cerrado**: exige `?token=<META_CATALOG_TOKEN>`. Sin esa variable, o
  con un token equivocado, responde 404. El feed expone el catálogo con
  existencias, así que no puede quedar abierto por olvidar una variable.
- Se cachea una hora en el borde (`s-maxage=3600`), tope de 5000 items.
- Las fotos de Cloudinary se envían cuadradas de 1080 con relleno blanco porque las
  fotos de producto son horizontales y los anuncios las recortan a 1:1 o 4:5. Antes de
  rellenar se recorta el margen de fondo (`e_trim:30`) y el producto se encaja en
  900×900, así todos ocupan lo mismo del cuadro (antes iban del 40 % al 90 %). Se pide
  `q_auto:best` porque muchas fotos ya llegaron comprimidas. Las URLs que ya traen
  transformación o no son de Cloudinary se envían igual.

#### Stock desde archivo del ERP — `POST /api/integrations/stock-sync`
Mientras no haya ERP conectado (fuente `ARCHIVO`), una automatización externa
(n8n) lee cada pocos minutos el archivo de existencias que sale del ERP y lo
envía aquí. Es un cargue de **solo stock**: no crea productos ni cambia precios,
nombres, fotos o publicación. Para todo lo demás sigue el importador de Excel.

- **Protección, falla cerrado:** `Authorization: Bearer $STOCK_SYNC_SECRET`. Sin
  la variable responde 503 en cualquier entorno; con un secreto equivocado, 401.
- **Cuerpo** (`stockSyncRequestSchema`): `{ items: [{ sku, stock }], generatedAt?,
  dryRun?, force?, mirrorStores?, source? }`, máximo 20.000 filas.
- **Cruce:** por `Variant.sku` exacto (formato `REFERENCIA_TALLA`); si no, sin
  distinguir mayúsculas y solo cuando es inequívoco. Los SKU repetidos se suman
  (una fila por bodega). Lo que no cruza se informa en `notFound`; lo que la
  tienda tiene y no viene en el archivo **no se toca** y se informa en `notInFile`.
- **Qué escribe** (`stock-sync.repository.ts`): `Variant.stock` y la fila de la
  bodega web de `InventoryLevel` (`storeLocationId = null`). Las dos, porque el
  formulario de producto del admin guarda el stock a partir de esa fila. Nunca
  toca las tiendas físicas, salvo que llegue `mirrorStores: true`: entonces copia
  el stock nuevo a las tiendas activas (`copyWebStockToStores`), igual que el
  botón del importador.
- **Qué resta del archivo** (`src/lib/stock-sync.ts`, funciones puras): lo
  apartado por pedidos sin pagar (`getReservedQuantities`), lo pagado por la web
  en las últimas `STOCK_SYNC_WEB_SALES_WINDOW_HOURS` horas (el ERP no lo descuenta
  hasta que registran la venta allá; sin esto cada cargue «devolvería» la unidad
  vendida) y el colchón `STOCK_SYNC_SAFETY_BUFFER`. Una venta ya registrada en el
  ERP dentro de la ventana se resta dos veces: queda una unidad de menos hasta que
  pasa la ventana, nunca una de más.
- **Reservas sin respaldo** (`src/lib/reservation-backing.ts`,
  `rebalanceReservationBacking`): si el archivo trae menos unidades que las
  apartadas por pedidos sin pagar (se vendieron en la tienda física), el faltante
  queda en `OrderItem.unbackedQuantity`, empezando por los pedidos más nuevos. Al
  liberar la reserva (vencida, rechazada o abandonada) solo vuelven a la venta las
  unidades respaldadas; antes volvían todas y la web mostraba una talla fantasma
  hasta el siguiente cargue (caso del pedido #AYL4TCG2, dic. 2026). Se recalcula
  desde cero en cada cargue, también en las tallas cuyo stock no cambia, y lo hacen
  igual el importador de Excel y la sincronización del ERP. Si se paga un pedido con
  unidades sin respaldo, el faltante pasa a otra reserva de la misma talla; si no
  hay ninguna, el pago se aprueba igual (nunca stock negativo) y queda un
  `console.error` «revisar a mano». La respuesta trae `unbackedReservations`.
- **Bloqueos (409, no se escribe nada):** `erp_owner` (el ERP gobierna el
  catálogo), `stale` (`generatedAt` más viejo que `STOCK_SYNC_MAX_AGE_MINUTES`) y
  `mass_zero` (más del 30 % de las tallas con stock, y al menos 25, quedarían
  en 0: casi siempre es un archivo incompleto; se fuerza con `force: true`).
- **Respuesta:** `received`, `matched`, `updated`, `unchanged`, `wentToZero`,
  `backInStock`, `notFoundCount`/`notFound`, `notInFileCount`/`notInFile`,
  `duplicatedSkus`, `heldBack`, `unbackedReservations` y `storesMirrored`. Con cambios, revalida
  `/productos` y `/admin/productos`.

### Validación
Zod valida en la capa de `validators/` antes de llamar servicios. Los errores se devuelven tipados.

## Stock por sede (informativo)

El ERP entrega las existencias por establecimiento y la web las publica en dos niveles:

| Dato | Dónde vive | Quién lo escribe | Para qué sirve |
|---|---|---|---|
| Total vendible por variante | `Variant.stock` | Sincronización ERP; se descuenta al pagar | Catálogo, filtros, selector de tallas, validación del checkout |
| Desglose por sede | `InventoryLevel` (`variantId` × `storeLocationId`) | Sincronización ERP para sedes con `StoreLocation.erpId`; el admin para sedes sin vínculo | Ficha de producto ("Fundadores: 2 · Centro: 1") y formulario administrativo |

Reglas:

- `StoreLocation.erpId` (único) vincula una tienda física con el establecimiento del ERP. La
  sincronización garantiza una sede por establecimiento: reutiliza la vinculada, enlaza por nombre
  una sede sin vínculo (`normalizeStoreName`) o la crea **oculta** con dirección/ciudad `Por definir`
  para que el administrador la complete en `/admin/tiendas` antes de publicarla.
- El desglose es **solo informativo**: la web no reserva ni aparta unidades de tienda y no ofrece
  recogida en sede. El cliente ve dónde hay existencias para comprarlas presencialmente.
- Al pagar un pedido se descuenta `Variant.stock` y, en la misma transacción, el desglose de las
  sedes con más existencias; la siguiente sincronización vuelve a alinear ambos con el ERP.
- El formulario de producto solo permite editar el stock de sedes sin vínculo ERP y solo reemplaza
  las filas de las sedes que envía, para no borrar el desglose sincronizado.
- La capa ERP expone el desglose de forma agnóstica: `ERPCatalogSnapshot.locations`,
  `ERPCatalogVariant.stockByLocation` y `IERPAdapter.listStockLocations?()`. Un ERP que no
  distinga sedes simplemente no los informa y la tienda sigue funcionando con el total.

## Atribución de pauta y ROAS

El problema que resuelve: Meta recibía las compras pero no podía amarrarlas a
ningún clic de anuncio, así que el ROAS quedaba en blanco en el administrador de
anuncios. No faltaba el evento, faltaban los identificadores del clic.

**Dónde vive el dato.** La atribución se congela en el `Order` al momento de
comprar (`attributionUtm*`, `webVisitorId`, `metaFbc`, `metaFbp`,
`metaUserAgent`). Tres razones: el primer toque del `WebVisitor` se puede perder
(cookie borrada, otro dispositivo), el webhook de pago corre sin navegador y no
puede leer cookies, y sumar plata por campaña necesita un dato inmutable.
`buildPurchaseAttribution` (`attribution.service.ts`) lo arma en la acción del
checkout; si falla, el pedido se crea igual: medir no puede tumbar una compra.

**El cruce es por id, no por nombre.** `attributionUtmId` viene de
`utm_id={{campaign.id}}`, que Meta rellena solo. Los nombres de campaña se
reescriben en el administrador de anuncios y se escriben con variaciones de
mayúsculas; el id no cambia. Los anuncios deben llevar el parámetro de URL
`utm_id={{campaign.id}}&utm_source=meta&utm_medium=paid&utm_campaign={{campaign.name}}&utm_content={{ad.id}}&utm_term={{adset.id}}`.

**Dos canales, y cada pedido va por uno solo** (`meta-conversions.service.ts`):

| Origen de la venta | `action_source` | Endpoint | Llave |
|---|---|---|---|
| Web | `website` | `/{pixelId}/events` | `fbc`, `fbp` |
| Click-to-WhatsApp | `business_messaging` | `/{datasetId}/events` | `ctwa_clid` del lead |

Mandar el mismo pedido por los dos lo contaría dos veces: la deduplicación por
`event_id` solo existe en el canal de la web. En el de mensajería **Meta no
deduplica** (lo dice su documentación), así que la guarda es nuestra:
`claimMetaMessagingEvent` hace un UPDATE condicional sobre
`metaMessagingEventAt: null` y solo se envía si esa escritura gana. Si el envío
falla no se libera la guarda: un evento perdido se reenvía a mano mirando el log
(`[meta-capi-wa]`), mientras que un duplicado infla los ingresos de la campaña y
empuja a subirle presupuesto a una pauta que no está vendiendo.

**Consentimiento.** `_fbc` y `_fbp` solo existen si la persona aceptó cookies y
el píxel cargó, así que el consentimiento se respeta por construcción. El
user-agent solo se guarda cuando hay alguno de los dos. Los UTM son datos
propios y la analítica de la tienda ya los registra sin consentimiento.

**Respaldo del `fbc`.** Un bloqueador de anuncios tumba el píxel aunque la
persona haya aceptado cookies, y ahí se pierde el `_fbc`. Por eso el servidor
arma su propio `fbc` desde el `fbclid` (formato `fb.1.<ms>.<fbclid>`) y lo
guarda en `WebVisitor.metaFbc`, solo con consentimiento. La cookie le gana al
respaldo porque el píxel la refresca con cada clic nuevo. A diferencia de los
UTM, **el `fbc` no es de primer toque**: Meta solo empareja dentro de los 7 días
siguientes al clic, así que conservar el primero para siempre lo dejaría vencido
justo cuando la persona vuelve por otro anuncio y compra. Se reemplaza cuando
llega un `fbclid` distinto.

**Credenciales** (todas en `StoreSettings`, nunca en el cliente):
`metaPixelId` + `metaAccessToken` (píxel y conversiones web),
`metaWhatsappDatasetId` + `metaWhatsappBusinessId` + `metaMessagingToken`
(mensajería; el token necesita `whatsapp_business_manage_events` con acceso
avanzado), y `metaAdAccountId` + `metaMarketingToken` (inversión, permiso
`ads_read`). Si faltan, el canal correspondiente no envía nada y lo registra.
Se cargan en **Admin → Integraciones → Marketing**; los tokens y los ids de
WhatsApp son de solo escritura y el admin solo ve `••••1234`.

**El `fbclid` y el consentimiento.** `/api/track` lee la cookie
`onestar_cookie_consent`: sin `accepted` no guarda nada del clic, y con
`rejected` borra el `WebVisitor.metaFbc` que hubiera. En la primera visita el hit
de aterrizaje sale *antes* de que la persona conteste el banner, así que
`WebAnalytics` guarda en memoria (nunca en el dispositivo) la URL de aterrizaje
con su `fbclid` y la hora del clic, y la reenvía con `replay: "consent"` cuando
llega `onestar_cookie_consent_changed`. El reenvío no crea `WebEvent` (la vista
ya contó) ni vuelve a escribir UTM, y el `fbc` lleva la hora del clic que manda
el navegador, acotada a los últimos 7 días. Aceptar, rechazar y volver a aceptar
deja el mismo valor.

**Inversión (API de Marketing).** `meta-insights.service.ts` pide
`/act_<cuenta>/insights` con `level=campaign` y `time_increment=1` (token en la
cabecera `Authorization`, nunca en la URL ni en los logs; timeout de 8 s; como
mucho 20 páginas y solo sigue `paging.next` hacia `graph.facebook.com`). El
gasto llega como texto en la moneda de la cuenta (`account_currency`), que se
guarda tal cual. `syncAdSpend()` (`ad-spend.service.ts`) re-baja los últimos 30
días y hace upsert por `[adAccountId, campaignId, date]`: re-sincronizar
sobrescribe, nunca suma. Si la descarga llegó completa, borra del rango los días
que Meta dejó de reportar (gasto reajustado a cero). Se dispara con el botón
«Sincronizar inversión» (Analítica e Integraciones, solo Super Admin); todavía
no hay sincronización programada.

**ROAS en `/admin/analitica`.** `findCampaignRevenue` agrupa `Order` por
`attributionUtmId`: solo ventas reales (`paymentStatus = APPROVED`, no
`CANCELLED`), cortadas por `paidAt`. Ingresos e inversión usan la misma ventana
en días calendario de Colombia (`lib/analytics/campaign-window.ts`), no "las
últimas 24 h" del resto del panel. Ninguna fila se descarta: campaña con gasto y
sin ventas = ROAS 0; inversión en cero = ROAS vacío (nunca se divide por cero);
ventas con un `utm_id` sin gasto = «sin inversión cruzada»; ventas con
`utm_campaign` pero sin `utm_id` = «sin utm_id» (enlace mal etiquetado); sin
nada = «Directo / sin campaña». Si la cuenta publicitaria no está en COP, esa
fila no calcula ROAS en vez de dividir monedas distintas.

**UTM normalizadas.** `readUtm()` guarda `utm_source`, `utm_medium`,
`utm_campaign` y `utm_id` en minúsculas y con espacios colapsados
(`Cyber_Monday` = `cyber_monday`); `utm_content` y `utm_term` quedan tal cual
porque pueden ser ids sensibles a mayúsculas. La migración
`20261130030000_normalizar_utm_visitantes` aplicó lo mismo al histórico de
`WebVisitor`.

## Google Tag Manager, GA4 y Google Ads

**Un solo contenedor.** Google Analytics 4 y Google Ads se configuran dentro de Google
Tag Manager (contenedor `GTM-MQNJPJ8B`, cuenta "one star"). En el servidor solo se
define `NEXT_PUBLIC_GTM_ID` (la variable que pasa `docker-compose.prod.yml`; `layout.tsx`
también lee `GTM_CONTAINER_ID` si está en el entorno). `NEXT_PUBLIC_GA_MEASUREMENT_ID` y
`NEXT_PUBLIC_GOOGLE_ADS_ID` quedan vacías: si se definen junto con GTM, GA4 cuenta cada
vista y cada compra dos veces.

**Cuándo carga.** `GoogleTagManager` solo se inyecta con el consentimiento de cookies
aceptado y nunca en `/admin`.

**Eventos de comercio.** `trackMetaEvent` (`src/lib/tracking/meta-pixel.ts`) también
escribe el evento en `window.dataLayer` con el formato de comercio electrónico de GA4,
mediante `src/lib/tracking/google-datalayer.ts`. Así Meta y Google ven el mismo embudo
sin duplicar llamadas en los componentes.

| Meta | dataLayer (GA4) | Dónde se dispara |
|---|---|---|
| ViewContent | `view_item` | ficha de producto |
| AddToCart | `add_to_cart` | ficha, compra rápida, chat, bono de regalo |
| InitiateCheckout | `begin_checkout` | checkout |
| Purchase | `purchase` | página de éxito del pago |

- Cada evento lleva `ecommerce.currency` (COP), `ecommerce.value` y `ecommerce.items`.
- `item_id` es el `Product.id`, el mismo id del feed de Meta y del futuro feed de Merchant Center.
- `purchase` lleva `transaction_id` = id del pedido, el mismo `eventId` que deduplica con
  la API de Conversiones de Meta. Así Google no cuenta dos veces una recarga de la página de éxito.
- Antes de cada evento se empuja `{ ecommerce: null }`.
- Con la opción `firstParty`, el mismo `trackMetaEvent` manda también el evento a la
  analítica propia (`add_to_cart`, `begin_checkout`): un solo punto de disparo para Meta,
  Google y la medición propia. Esa parte sale una sola vez y sin depender del consentimiento.

**Dentro de GTM** (se publica desde tagmanager.google.com, sin desplegar la tienda):
- Etiqueta de Google `G-CB8YLTH0E4` en todas las páginas. Las vistas de las navegaciones
  internas las mide la medición mejorada de GA4 (cambios de historial).
- Eventos GA4 `view_item`, `add_to_cart`, `begin_checkout` y `purchase`, con los datos de
  comercio electrónico tomados del dataLayer.
- Vinculación de conversiones en todas las páginas.
- Conversión "Compra" de Google Ads (`AW-17763674732`) en `purchase`, con valor, moneda y
  `transaction_id`.

**CSP.** `www.google.com` y `www.google.com.co` en `connect-src`, y `td.doubleclick.net`
en `frame-src`, para las conversiones y audiencias de Google Ads.

## Variables de Entorno Requeridas

> Inventario completo y comentado: **`.env.example`** (versionado).
> Procedimiento de despliegue: **`docs/deploy-docker.md`**.

```bash
# Base de datos
POSTGRES_USER=...                 # Inicializa el contenedor PostgreSQL de producción
POSTGRES_PASSWORD=...             # Solo en el entorno del servidor; nunca versionar
POSTGRES_DB=...                   # Base creada por el contenedor PostgreSQL
DATABASE_URL=postgresql://...     # Conexión de runtime. En producción agregar ?connection_limit=10&pool_timeout=20
                                  # (src/server/db/prisma.ts comparte un solo PrismaClient por proceso; con 10
                                  # conexiones por instancia queda margen bajo el max_connections=100 de Postgres)
DIRECT_URL=postgresql://...       # Conexión directa para migraciones de Prisma
DATABASE_STARTUP_MAX_ATTEMPTS=12  # Intentos de conexión del entrypoint Docker antes de abortar
DATABASE_STARTUP_RETRY_SECONDS=5  # Segundos entre sondeos de conexión del entrypoint
DATABASE_STARTUP_PROBE_TIMEOUT_SECONDS=5 # Timeout de cada sondeo; rango permitido 1..60
# En el despliegue Docker ambas apuntan al mismo Postgres. Si algún día se usa un
# pooler externo NO son intercambiables: DATABASE_URL debe ir al pooler (modo
# transaction) con ?pgbouncer=true, y DIRECT_URL a la conexión directa, porque
# `prisma migrate` necesita una sesión persistente para los advisory locks y el
# DDL transaccional.

# Autenticación (better-auth)
AUTH_SECRET=...                   # Secret para firmar sesiones
BETTER_AUTH_SECRET=...            # Alias soportado por auth.ts
BETTER_AUTH_URL=http://localhost:3000
NEXT_PUBLIC_APP_URL=http://localhost:3000

# Integración ERP (agnóstica — ver src/server/erp/)
ERP_PROVIDER="null"               # "null" | "alegra" | "siigo" | "loggro" | (futuro)
ALEGRA_EMAIL=""                   # Email de la cuenta Alegra
ALEGRA_API_KEY=""                 # API Key de Alegra
LOGGRO_API_TOKEN=""               # Token Bearer de conexión para Loggro Pymes
LOGGRO_BASE_URL=""                # Base URL para Loggro Pymes (default: https://api.loggro.com)
LOGGRO_ESTABLECIMIENTO_UUID=""    # (opcional) UUID del establecimiento para consultar existencias
LOGGRO_BODEGA_UUID=""             # (opcional) UUID de la bodega; si se omiten, se auto-detectan
LOGGRO_STOCK_SCOPE="all"          # "all" suma el stock de todas las tiendas | "primary" solo la sede principal
LOGGRO_IVA_RATE="0.19"            # Tasa de IVA de RESPALDO: solo aplica a ítems sin `ivaVenta` válido (ver nota abajo)
ERP_CATALOG_WRITES_ENABLED="false" # Fail-closed: habilitar solo tras validar dry-run y reparar duplicados
DISABLE_INTERNAL_CRON=""          # "1" apaga los cron internos; usar solo con disparador externo
CRON_SECRET=""                    # (opcional) Protege /api/cron/sync-erp para disparadores externos

# Stock desde archivo del ERP (POST /api/integrations/stock-sync, lo llama n8n)
STOCK_SYNC_SECRET=""              # OBLIGATORIA para usarlo: sin ella responde 503 (openssl rand -hex 32)
STOCK_SYNC_MAX_AGE_MINUTES="120"  # (opcional) Antigüedad máxima del archivo; 0 = no validar
STOCK_SYNC_WEB_SALES_WINDOW_HOURS="24" # (opcional) Ventas web pagadas que el ERP aún no descuenta; 0 = no restar
STOCK_SYNC_SAFETY_BUFFER="0"      # (opcional) Unidades por talla que no se publican

# Marketing / Meta (píxel, conversiones, mensajería e inversión se configuran en /admin/integraciones; no usan variables)
META_CATALOG_TOKEN=""             # OBLIGATORIA para el feed: /api/meta/catalogo exige ?token=<valor>; sin ella responde 404

# Correos transaccionales (Resend — ver src/server/email/)
RESEND_API_KEY=""                 # API key de Resend (https://resend.com/api-keys)
EMAIL_FROM="One Star <onboarding@resend.dev>"  # Remitente. En producción usa un dominio verificado en Resend
RESEND_WEBHOOK_SECRET=""          # Firma del webhook /api/resend/webhook (bajas y quejas de spam desde campañas). Sin él responde 503
# Para Siigo u otro ERP, documentar sus variables aquí al agregar el adaptador

# Sentry (observabilidad — opcionales en desarrollo, requeridas en producción)
SENTRY_DSN=https://...@o0.ingest.sentry.io/...   # DSN del proyecto Sentry (server)
NEXT_PUBLIC_SENTRY_DSN=https://...               # DSN público (client bundle)
SENTRY_ORG=one-star                              # Slug de la organización en Sentry
SENTRY_PROJECT=one-star-web                      # Slug del proyecto en Sentry
SENTRY_AUTH_TOKEN=...                            # Token para subir source maps en CI

# ePayco (pasarela de pagos — integrada)
NEXT_PUBLIC_EPAYCO_PUBLIC_KEY=...   # Llave pública del dashboard de ePayco
EPAYCO_PRIVATE_KEY=...              # Llave privada (solo servidor) para firmar webhook
EPAYCO_CUSTOMER_ID=...              # ID del cliente en ePayco (p_cust_id_cliente)
NEXT_PUBLIC_EPAYCO_TEST=true        # "true" en staging, "false" en producción

# Mercado Pago (Checkout Pro sobre la API de Orders — opcional; sin token no se ofrece)
MERCADOPAGO_ACCESS_TOKEN=APP_USR-... # Access Token (solo servidor). Pruebas en local, producción en el servidor
MERCADOPAGO_WEBHOOK_SECRET=...       # "Firma secreta" de Configuración de Webhooks (evento Order). Sin ella el webhook responde 503
MERCADOPAGO_MAX_INSTALLMENTS=12      # Opcional: máximo de cuotas con tarjeta (1 a 36)

# Almacenamiento de fotos (src/server/storage — /api/upload, /api/mcp/upload, subir_imagen, PDF legales)
# Desde dic. 2026 todo se sube al Worker `fotos-onestar` de Cloudflare (bucket R2 detrás):
# PUT {FOTOS_BASE_URL}/u/{carpeta}/{nombre}.{ext} con "Authorization: Bearer {FOTOS_UPLOAD_SECRET}".
# Las fotos JPG/PNG/AVIF/WebP se convierten a WebP (lado largo máx. 2400 px) con el sharp que trae Next;
# GIF, video y PDF suben tal cual. Si STORAGE_PROVIDER no está y FOTOS_BASE_URL sí, se usa Cloudflare.
STORAGE_PROVIDER=cloudflare      # "cloudflare" (recomendado) o "cloudinary" (cuenta deshabilitada, solo compatibilidad)
FOTOS_BASE_URL=https://fotos-onestar.fotos-onestar.workers.dev  # Host del Worker (también en src/lib/store-photo-host.ts)
FOTOS_UPLOAD_SECRET=...          # Mismo valor que el secreto UPLOAD_SECRET del Worker (solo servidor)
# Cloudinary (solo compatibilidad; la cuenta ljyyhmry está deshabilitada y su API responde "disabled customer")
CLOUDINARY_CLOUD_NAME=...        # Nombre del cloud (Dashboard > Settings)
CLOUDINARY_API_KEY=...           # API Key
CLOUDINARY_API_SECRET=...        # API Secret (solo servidor)

# Chatbot de ventas (ver src/server/services/ai-chat.service.ts)
ANTHROPIC_API_KEY=...            # Sin esto, el chat responde "no disponible" en vez de romper la página
ANTHROPIC_MODEL=claude-sonnet-5  # Opcional; ya es el default

# API del Asistente WhatsApp (n8n — ver /api/assistant/* y src/server/services/assistant-auth.service.ts)
# GET /api/assistant/products acepta q, brand, gender, size, maxPrice, limit (1-5) y onSale=true
# (solo productos en oferta: Black Week, descuentos por marca). salePrice != null = precio con descuento.
# Si q no encuentra nada, repite la búsqueda quitando la última palabra (máx. 3 veces, nunca vacía) y responde
# relaxedQuery + note para que el asistente presente esos productos como parecidos.
# La búsqueda por texto (src/lib/search-terms.ts, también la de la tienda) recorta plurales y masculino/femenino
# (negro/negra → "negr"), ignora palabras de relleno y la talla escrita después de "talla".
# Cada producto trae whatsappImageUrl (foto JPG nítida hasta 1200 px para enviarla como imagen, no como
# vista previa de enlace) y otherColors: los demás colores de su familia publicados y con stock (con size,
# solo los que tienen esa talla). GET /api/assistant/stock agrega whatsappImageUrl y otherColors (con la
# talla pedida) cuando existen, para ofrecer "también lo tenemos en …".
ASSISTANT_API_KEY=...            # Clave requerida en x-assistant-key (sin ella los endpoints responden 503)
ASSISTANT_RATE_LIMIT_PER_MIN=60  # Rate limit general por minuto (default: 60)
ASSISTANT_PHONE_RATE_LIMIT_PER_MIN=30 # Rate limit por waPhone por minuto en rutas POST de leads (default: 30)

# Seguimiento de Envíos (Envía — ver src/server/shipping/tracking/)
ENVIA_API_URL=...                # URL del servicio de tracking de Envía (opcional, sin ella tracking=null)
ENVIA_API_TOKEN=...              # Token Bearer de autenticación para Envía (opcional)
ENVIA_TRACKING_URL_TEMPLATE="https://envia.co/rastreo?guia={guia}" # Plantilla para trackingUrl público
```

**Nota sobre el IVA de Loggro (`LOGGRO_IVA_RATE`).** Loggro entrega el precio
de venta SIN IVA y el contrato del core (`basePrice`) es el precio final que
paga el cliente, así que el adaptador suma el IVA al normalizar el catálogo
(`src/server/erp/adapters/loggro-pricing.ts` y `loggro-catalog.normalizer.ts`).
La tasa se resuelve por ítem, en este orden:

1. `ivaVenta` del ítem vendible (porcentaje, ej. `"19.00"`, `"5.00"`, `"0"`).
2. `ivaVenta` de la definición padre (`definicion: true`) a la que pertenece.
3. `LOGGRO_IVA_RATE` (default `0.19`), solo cuando ninguno de los anteriores
   viene o es válido.

Reglas de validez: se acepta string o número, con punto o coma decimal; los
valores `>= 1` se leen como porcentaje y los menores como fracción; negativos,
no numéricos o `>= 100 %` se descartan y se cae al siguiente nivel. `"0"` es
válido e identifica un ítem exento: se publica a precio neto aunque la tasa
global sea 19 %. En consecuencia, `LOGGRO_IVA_RATE=0` ya NO desactiva el IVA
para ítems que traen `ivaVenta`; solo afecta a los que no lo traen. El precio
siempre se redondea al peso más cercano.

Variables pendientes de definir:
- `RESEND_API_KEY` (o equivalente de email)
- `GA4_MEASUREMENT_ID`

Meta Pixel y API de Conversiones **no usan variables de entorno**: el ID del
píxel, el token de la API de Conversiones y el código de evento de prueba se
administran desde `/admin/integraciones` (sección Marketing) y viven en la
tabla `StoreSettings`. El token nunca se envía al navegador; solo lo lee
`src/server/services/meta-conversions.service.ts`, que dispara el `Purchase`
server-side desde el webhook de ePayco con `event_id` = id del pedido para que
Meta lo deduplique contra el `Purchase` del píxel. `BETTER_AUTH_URL` se reutiliza
como base de `event_source_url`.

## Despliegue

El despliegue es un contenedor Docker construido con `output: "standalone"`,
junto a un PostgreSQL propio. El proceso Node queda vivo entre peticiones, así
que las tareas programadas viven dentro de la aplicación.

| | Configuración actual |
|---|---|
| Dónde | contenedor Docker (local, VPS, Lightsail) |
| Postgres | contenedor `db` |
| Sync ERP | `node-cron` despierta cada minuto; PostgreSQL decide el vencimiento |
| Vencimiento de pedidos | `node-cron` a las 07:30 |

**Programación del cron.** `node-cron` requiere un proceso vivo entre
ejecuciones, y el contenedor lo tiene. `instrumentation-node.ts` programa las
dos tareas al arrancar.

Los endpoints `GET /api/cron/sync-erp` y `GET /api/cron/expire-orders` siguen
existiendo para un disparador externo (crontab, EventBridge) con
`Authorization: Bearer $CRON_SECRET`. Si se usa uno, hay que apagar el cron
interno con `DISABLE_INTERNAL_CRON=1` para no ejecutar la tarea dos veces; con
un disparador externo, la frecuencia efectiva nunca supera su propia cadencia,
por más que el administrador configure un intervalo menor.

`erp-sync-scheduler.service.ts` usa `ErpSyncConfig` como fuente de verdad.
`instrumentation-node.ts` y `/api/cron/sync-erp` solo despiertan el coordinador;
no contienen una frecuencia de negocio fija.

`CRON_SECRET` es *fail-closed*: en producción, sin ella el endpoint responde
`503` en vez de ejecutar la sincronización sin autenticar.

Procedimiento paso a paso: **`docs/deploy-docker.md`**.

En servidor propio, el entrypoint del `runner` sondea PostgreSQL con reintentos
acotados y ejecuta `prisma migrate deploy` antes de `node server.js`; nunca
ejecuta seed. Por defecto intenta 12 veces, limita cada sondeo a 5 segundos y
pausa 5 segundos entre fallos. Los límites se configuran con las variables
`DATABASE_STARTUP_*` documentadas arriba. Cada ejecución del entrypoint tiene un
límite finito; `restart: unless-stopped` inicia un ciclo nuevo tras una salida
fallida y recupera la tienda cuando Docker o el VPS reinician. Un fallo de
conexión o migración impide iniciar la aplicación en ese ciclo. Los comandos
operativos explícitos omiten esta preparación. El CLI aislado y fijado del
`runner` usa el manifest y lock exclusivos de `docker/prisma-cli/`; para
actualizarlo se cambia la versión exacta y se regenera `package-lock.json` con
npm 10.8.2 dentro de `node:20-alpine`. El runner usa `npm ci`, por lo que
cualquier drift hace fallar el build. El lock fija versiones, tarballs e
integridades npm, pero no vuelve byte-idéntica la imagen completa: la base
Alpine, APK y la arquitectura todavía varían. Ningún servicio publica puertos:
el reverse proxy se conecta a `onestar_frontend` y PostgreSQL queda aislado en
`onestar_backend`. Las variables `NEXT_PUBLIC_*` se entregan como argumentos de
build y requieren reconstruir la imagen cuando cambian.

### Invariante de migraciones: expand/contract

Las migraciones aplicadas son inmutables y *forward-only*. CI compara únicamente
los `prisma/migrations/*/migration.sql` cambiados contra el SHA base real del
evento: una migración histórica modificada, eliminada o renombrada falla; una
migración nueva con DDL destructivo también falla. Las expansiones deben permitir
que la versión anterior y la nueva convivan: las columnas nuevas son nullable o
tienen un valor generado/default compatible. `DEFAULT NULL` no cuenta; una
columna `PRIMARY KEY` también es required, y retirar después el default de una
columna required vuelve insegura la expansión. Esto incluye `PRIMARY KEY` de
tabla sobre una columna recién agregada, `SET DEFAULT NULL`, `DROP DEFAULT` y
`DROP IDENTITY` posteriores. Un `ON DELETE SET DEFAULT` referencial no es un
default propio. `SERIAL` e `IDENTITY` sí cuentan como valores generados mientras
no se retiren.

Los cambios incompatibles se separan en tres despliegues:

1. **Expand:** agregar objetos compatibles y ejecutar `prisma migrate deploy`
   antes de reemplazar la aplicación.
2. **Migrar consumidores:** backfill si aplica, retirar del código el uso del
   objeto antiguo y crear o actualizar en ese mismo commit el manifiesto
   `prisma/migration-contracts/<id>.json`. Luego desplegar y verificar ese commit
   en producción.
3. **Contract:** en una migración posterior, declarar
   `-- onestar:contract-after <sha>` y `-- onestar:contract-id <id>`, y recién
   entonces eliminar o renombrar el objeto. CI exige que `<sha>` exista y sea
   ancestro del SHA base, que ese commit haya creado o actualizado el manifiesto
   válido, que `objects` coincida exactamente con los objetivos canónicos del
   DDL y que su contenido sea byte-a-byte idéntico en preparación, base y
   `HEAD`, sin cambios intermedios aunque se restauren los mismos bytes. Un merge
   que integra el manifiesto puede ser el SHA de preparación si lo cambia contra
   su primer padre; un merge ajeno no sirve. La historia entre base y `HEAD`
   tampoco puede tocar el manifiesto. Cada ID sólo
   autoriza una migración: CI rechaza duplicados nuevos o un marcador ya
   consumido en la base. Antes de correr `migrate deploy`, el operador todavía
   debe confirmar manualmente que el commit de preparación sí llegó a
   producción.

El esquema v1, el formato `table:/column:/type:/constraint:` de los objetivos y
la secuencia operativa están definidos en
`prisma/migration-contracts/README.md`. Para verificar unicidad, CI sólo indexa
marcadores `contract-id` históricos; no reevalúa el DDL aplicado. Si la evidencia
cambia después de la preparación, la contracción falla y requiere un contrato
nuevo.

El gate detecta `DROP TABLE/COLUMN/TYPE/CONSTRAINT`, renombres de tabla o
columna, `TRUNCATE`, cambios de tipo, `SET NOT NULL` y columnas nuevas `NOT NULL`
sin default; ignora menciones dentro de comentarios y literales SQL. No existe
bypass silencioso. `DO` y `CALL` top-level se rechazan porque el SQL procedural
no puede verificarse estáticamente; esto no amplía el catálogo DDL y DML sigue
fuera de alcance. En producción siguen prohibidos `prisma db push` y
`prisma migrate dev`.

El reverse proxy es también la frontera de confianza para el límite de login
administrador: debe eliminar cualquier `X-Real-IP` recibido del cliente y
reescribirlo con la IP remota observada. La aplicación valida exclusivamente
esa cabecera e ignora `X-Forwarded-For`; si `X-Real-IP` falta o no contiene una
IP válida, agrupa el intento bajo `unknown` para fallar de forma cerrada. El
contenedor `app` no debe exponerse directamente a Internet.

El límite admite cinco intentos por correo e IP confiable cada quince minutos.
Cuando la IP no es confiable, el balde compartido `unknown` admite veinte para
reducir el riesgo de que un tercero bloquee al administrador, pero nunca omite
el control: el vigesimoprimero se rechaza antes de consultar credenciales. Una
cabecera ausente, vacía o inválida también genera un evento Sentry `warning`
con fingerprint estable y únicamente tags operativos (`security_event` y
`reason`); no se envían correo, contraseña, IP ni el valor crudo de la cabecera.
Como defensa final, el `beforeSend` del proceso Node reconstruye este evento
desde una allowlist: solo conserva `event_id`, `timestamp`, `platform`, `level`,
`message`, `fingerprint` y los tags exactos `security_event` y `reason`. Request,
cookies, usuario, breadcrumbs, contexts, extra, transacción, excepción y
cualquier otro campo heredado se descartan; los demás tipos de evento Sentry no
se modifican.

El proceso deduplica la alerta durante quince minutos después de que
`captureMessage` retorna correctamente. Si Sentry lanza una excepción, la
autenticación continúa y la siguiente solicitud puede reintentar la alerta sin
esperar el cooldown. Para convertir el evento en una notificación a personas
todavía debe configurarse la regla correspondiente en el proyecto de Sentry;
esa configuración externa no pertenece al código de la aplicación.

## Capa ERP — Referencia Rápida

```
src/server/erp/
├── ports/erp.port.ts        ← IERPAdapter — LEER ANTES de tocar integraciones
├── adapters/
│   ├── null.adapter.ts      ← activo en dev (ERP_PROVIDER=null)
│   ├── alegra.client.ts     ← HTTP client Alegra (no usar directamente)
│   ├── alegra.adapter.ts    ← implementación Alegra
│   ├── loggro.client.ts     ← HTTP client Loggro (no usar directamente)
│   └── loggro.adapter.ts    ← implementación Loggro
├── erp.container.ts         ← getERPAdapter() — punto de entrada
├── erp.types.ts             ← ERPInvoice, ERPCustomer, ERPSyncResult, …
└── index.ts                 ← barrel: import { getERPAdapter } from "@/server/erp"
```

**Documentación Detallada de Integraciones:**
- [Loggro ERP: Arquitectura de Sincronización y Agrupación de Catálogo](docs/integrations/loggro-erp.md)

**Regla:** El código de negocio SOLO importa desde `@/server/erp` (el barrel).
Nunca importar adaptadores o clientes directamente.

---

## Fuente de Verdad del Catálogo (ERP vs ARCHIVO)

### Contexto y Decisión de Negocio
En producción (`new.tiendaonestar.com`), la variable `ERP_PROVIDER` permanece en `null` mientras se completa la transición hacia Mekano. Sin embargo, persisten ~513 productos heredados de Loggro que conservan un identificador `erpId` en base de datos (con stock en 0 y precios desactualizados). Adicionalmente, se cargan y curan manualmente imágenes de Cloudinary, descripciones y categorías.

Por decisión de negocio, mientras no exista un ERP conectado, el **archivo Excel de inventario es la fuente de verdad en tiempo real** para precios, stock y tallas disponibles.

### Regla Canónica: `isErpCatalogOwner()`
La condición de pertenencia o bloqueo por ERP **no debe depender únicamente de `product.erpId` o `variant.erpId`**. En su lugar, todo el sistema utiliza el helper canónico:

```ts
import { isErpCatalogOwner } from "@/server/services/catalog-source.service"
```

El helper devuelve `true` **únicamente** si se cumplen dos condiciones simultáneas:
1. La configuración de la tienda (`StoreSettings.catalogSource`) está fijada en `"ERP"`.
2. Existe un proveedor de ERP válido configurado en el entorno (`ERP_PROVIDER` distinto de vacío/null).

Si cualquiera de las dos condiciones no se cumple (por ejemplo, `catalogSource = "ARCHIVO"` o `ERP_PROVIDER = null`), `isErpCatalogOwner()` devuelve `false`.

### Comportamiento según el Modo

1. **Modo ARCHIVO (`isErpCatalogOwner() === false`):**
   - **Importador Excel:** Actualiza precio base, precio de oferta, stock de variante y el `InventoryLevel` web (`storeLocationId = null`) de productos con `erpId`. Nunca elimina `erpId`, imágenes existentes, familias de color ni productos relacionados.
   - **Prevención de duplicados por SKU base:** El importador analiza el SKU base mediante `parseSku(sku).baseSku` (que coincide con el `slug` del producto). Si el producto ya existe con unas tallas y el archivo trae otras, se agregan como variantes al producto existente sin crear un segundo producto duplicado (ej. caso `132173C`).
   - **Cruce de variantes:** Se cruza por coincidencia exacta de SKU; si no coincide, por `(baseSku + talla normalizada)`.
   - **Protección de curación manual:** El importador soporta `textUpdateMode: "fill_empty"` (por defecto), conservando intactas las descripciones, imágenes y datos manuales, y actualizando siempre precios y stock.
   - **Formulario de producto (`ProductForm`):** Los campos de precio base, precio oferta y stock web son editables en el panel de administración aún si el producto tiene `erpId`.
   - **Plan de variantes (`buildProductVariantUpdatePlan`):** Permite actualizar tallas y stock en variantes con `erpId`, y no arroja `ERP_VARIANT_MISSING` al eliminar variantes.

2. **Modo ERP (`isErpCatalogOwner() === true`):**
   - Se mantiene el comportamiento estricto: Loggro/Mekano gobierna variantes y stock. El importador rechaza con `"Gestionado por ERP"` y el plan de actualización lanza `ERP_VARIANT_MISSING` si se omite una variante sincronizada.

### Interruptor en Panel de Administración
- **Ruta:** `/admin/integraciones` (`CatalogSourceSwitch.tsx`).
- **Seguridad:** Restringido exclusivamente al rol **Super Admin** (`requireSuperAdmin`).
- **Persistencia:** Almacenado en la columna `catalogSource` de la tabla `StoreSettings` (con valor por defecto `'ARCHIVO'`).

---

## Optimización y Entrega de Imágenes con Cloudinary

### Problema Resuelto
Por defecto, `next/image` procesa y redimensiona imágenes remotas en el servidor local Node.js (`/_next/image`). Al cargar catálogos con cientos de fotos de Cloudinary en un VPS con recursos acotados, las solicitudes concurrentes saturaban la CPU y memoria del servidor, provocando imágenes rotas (504/timeout) y degradando severamente el LCP móvil.

### Solución: Custom Loader de Cloudinary
Se implementó un loader desacoplado en `src/lib/cloudinary-loader.ts` configurado globalmente en `next.config.ts`:

```ts
// next.config.ts
images: {
  loader: "custom",
  loaderFile: "./src/lib/cloudinary-loader.ts",
}
```

- **Para URLs de Cloudinary (`res.cloudinary.com`):** Inserta transformaciones de borde automáticas (`f_auto,q_auto,w_{width}`) dentro del segmento `/image/upload/`. La optimización y compresión se delega íntegramente al CDN de Cloudinary.
- **Para cualquier otra URL (locales o externas):** Retorna la URL original sin transformaciones.
- **Protección LCP:** Reduce la carga de CPU del VPS a cero para el pipeline de imágenes y entrega tamaños optimizados según el viewport del dispositivo móvil.


## Sistema visual de la tienda pública

Especificaciones de fotos, videos, 360° y banners para el equipo de contenido: [`docs/guia-fotografia-producto.md`](guia-fotografia-producto.md).

Basado en `MANUAL_MARCA.md` (rojo 10 % solo para acentos y CTA, grises 60 %, negro 30 %; Barlow para títulos, Montserrat para texto). Los tokens viven en `.public-storefront` (`src/app/globals.css`) y solo aplican a la tienda; admin, checkout y auth conservan sus estilos.

- **Utilidades:** `bg-store-canvas`, `bg-store-surface`, `text-store-ink`, `text-store-muted`, `rounded-store-{sm,md,lg,xl}`, `shadow-store-{raised,float}`.
- **Primitivas CSS:** `.store-section` (ritmo vertical), `.store-gutter` (márgenes laterales), `.store-heading` (titular de sección), `.store-eyebrow`. Crecen por breakpoint (móvil → `md` → `xl`), no por componente: toda sección nueva del landing builder debe usarlas.
- **Primitivas React:** `src/components/storefront/public-primitives.tsx` (`PublicButton`, `SectionHeading`, `MediaFrame`, `EditorialSurface`).
- **Tipografía:** usar `font-barlow` / `font-montserrat`. `font-[var(--font-barlow)]` no funciona en Tailwind v4 (lo interpreta como peso) y dejaba los títulos en Montserrat.
- **Breakpoints:** mobile-first. El layout de escritorio (header con menú, sidebar de filtros) empieza en `lg` (1024px); por debajo hay header compacto, filtros flotantes y `MobileBottomNav` (oculto en ficha, carrito y checkout, que tienen barra propia).
- **Movimiento:** el contenido se pinta visible desde el servidor; las animaciones de entrada solo desplazan (`ScrollReveal`/`Reveal`), nunca ocultan con `opacity: 0`, para no generar huecos al hacer scroll ni retrasar el LCP. Siempre respetar `prefers-reduced-motion`.

### Landings y secciones (landing builder)

- `LandingSection.page` agrupa secciones por landing: `home` es `/`; cualquier otro slug (`^[a-z0-9-]+$`) se publica en `/campanas/<slug>` cuando tiene al menos una sección activa. Se crean desde `/admin/landing-builder?page=<slug>` (selector "Landing que editas").
- Guardar una sección escribe `draftConfig`. La vista previa (`?preview=true`, solo con sesión de admin) muestra ese borrador. `publishLandingPage` lo copia a `config` y limpia el borrador. Sin sesión, `?preview=true` sigue mostrando lo publicado.
- `src/components/landing/LandingSections.tsx` es el registro de secciones: agregar un tipo = valor en `LandingSectionType` + entrada en `SECTION_RENDERERS` + campos en el editor.
- **Hero escenario de producto:** un `campaignHero` con `foregroundMedia` (PNG sin fondo) y sin imágenes de fondo se muestra con el producto flotando sobre la primera palabra del titular en gigante, sombra elíptica y flecha de rotación.
- **Intro de marca:** `StoreIntro` cubre la home ~1 s solo en la primera visita de la sesión (`sessionStorage`), sin `?preview` y sin movimiento reducido. La página ya está renderizada debajo; la capa se activa con un script con nonce antes del primer pintado.

## One Star Club (comunidad y fidelización)

- **Membresía gratuita** ligada a la cuenta de cliente: `User.clubMember` y `User.clubJoinedAt`. Se activa al registrarse (opción "Unirme a One Star Club", marcada si se llega desde `/club`) o después desde `/club` o la pestaña "One Star Club" de Mi cuenta. Se puede salir en cualquier momento.
- **Newsletter con consentimiento explícito** (Habeas Data): `User.marketingConsentAt` guarda cuándo se aceptó; `null` = no aceptó o lo retiró. Es una casilla aparte y desmarcada; unirse al club no implica aceptar correos.
- **Promociones exclusivas:** cupones con `Coupon.clubOnly = true` (casilla "Solo para One Star Club" en `/admin/cupones`). `/club` los lista con el código visible solo para miembros, y `validateCouponForOrder(code, items, { isClubMember })` los rechaza para no miembros tanto al aplicarlos (`validateCouponAction`, según la sesión) como al pagar (`placeOrder`).
- **Lógica:** `src/server/services/club.service.ts` (estado, unirse, salir, consentimiento, promociones); acciones en `src/app/club/actions.ts` (solo clientes con sesión, nunca administradores).
- **Bienvenida:** `sendClubWelcomeEmail` (Resend) se envía una sola vez, al unirse por primera vez.
- **Admin:** `/admin/clientes` filtra por "Miembros de One Star Club" y "Suscritos al newsletter", y `/admin/clientes/exportar-newsletter` descarga en CSV solo a quienes dieron consentimiento, para cargarlos en la herramienta de envío de correos.
- La sección "Newsletter" del constructor ahora invita al club (no hay formulario suelto de suscripción sin cuenta).

## Integración con Addi (Widget Oficial)

- **Componente Oficial (`AddiWidget`):** Carga el web component `<addi-widget>` oficial (`https://s3.amazonaws.com/widgets.addi.com/bundle.min.js`) mediante `next/script` con estrategia `afterInteractive` y nonce de la CSP.
- **Configuración Dinámica:** Consulta server-side `https://channels-public-api.addi.com/allies/{ally_slug}/config?requestedamount={monto}` (`src/server/services/addi-config.service.ts`) con caché corto y tolerancia a fallos.
- **Respaldo si el servidor no puede leer la configuración:** cuando esa consulta falla (error de red, 403 por firewall, respuesta inválida), `getAddiWidgetEvaluation` no oculta Addi: devuelve `available: true` con `source: "fallback"` y el rango `ADDI_MIN_AMOUNT`–`ADDI_MAX_AMOUNT` (por defecto 50.000–3.000.000 COP; valores inválidos o mínimo mayor que máximo vuelven a los de por defecto). El widget oficial consulta a Addi desde el navegador y el pago lo valida Addi al iniciar. Si la consulta sí responde, manda la respuesta de Addi (aliado inactivo sigue oculto).
- **Validación de Elegibilidad:**
  - Si el aliado está inactivo (`isActiveAlly = false`) o la política no es visible (`policy.isVisible = false`), el widget se oculta.
  - Si el monto se encuentra fuera del rango crediticio (`[minAmount, maxAmount]`), se despliega un aviso accesible ("Addi aplica para compras entre X y Y") sin inventar cuotas ni ocultar la información.
  - El campo `policy.discount` es meramente visual y nunca altera el precio del producto o carrito.
- **Variables de Entorno:**
  - `ADDI_ALLY_SLUG`: Slug del aliado comercial asignado por Addi (por defecto `onestar-ecommerce`). Solo para el widget.
  - Pago (`src/server/services/addi-payment.service.ts`): `ADDI_API_URL`, `ADDI_AUTH_URL`, `ADDI_AUDIENCE` (solo staging), `ADDI_CLIENT_ID`, `ADDI_CLIENT_SECRET`. Sin ellas el botón "Pagar a cuotas con Addi" responde error y no se llama a Addi.
  - Respaldo del widget: `ADDI_MIN_AMOUNT` y `ADDI_MAX_AMOUNT` (pesos enteros, opcionales). Solo se usan si el servidor no puede leer la configuración pública de Addi.
  - Callback `POST /api/addi/callback`: `ADDI_CALLBACK_USER` y `ADDI_CALLBACK_PASSWORD` (Basic auth). Sin ellas responde 503. Reutiliza `applyPaymentNotification` (idempotente) y devuelve el mismo JSON recibido.
  - Estados del callback: `APPROVED` → aprobado; `REJECTED`/`DECLINED` → rechazado (cancela el pedido, libera stock y cupón, correo de pago rechazado); `ABANDONED` → abandonado (libera la reserva, el pedido sigue abierto para pagar con otra pasarela, sin correo); `INTERNAL_ERROR` → fallido.
  - Al aprobarse cualquier pago, `applyPaymentNotification` corrige `Order.paymentMethod` a la pasarela que de verdad cobró (`epayco`, `addi` o `mercadopago`) antes de marcar `PAID`.

## Integración con Mercado Pago (Checkout Pro, API de Orders)

Se usa la API de Orders porque Mercado Pago marcó la de Preferencias como legado: sigue funcionando, pero las funciones nuevas solo salen en Orders.

- **Disponibilidad:** `getMercadoPagoAvailabilityAction` devuelve `true` solo si existe `MERCADOPAGO_ACCESS_TOKEN`. Sin token, el checkout no muestra la opción ni el botón (falla cerrado).
- **Inicio del pago** (`src/server/actions/mercadopago.actions.ts` → `src/server/services/mercadopago-payment.service.ts`): el pedido se crea como siempre (nace `epayco`). Si el cliente eligió Mercado Pago, `startMercadoPagoPaymentAction` valida dueño (cuenta o invitado con token firmado) y que el pedido siga `PENDING`, y crea la order con `POST https://api.mercadopago.com/v1/orders` (`type: online`, `processing_mode: manual`, `capture_mode: automatic_async`, `external_reference` = id del pedido, `X-Idempotency-Key` aleatorio). Los montos salen del pedido guardado, en pesos enteros; como la API exige que los ítems sumen `total_amount`, se detallan productos y envío y, si hay descuento, se manda una sola línea con el total. Solo si Mercado Pago responde con un `checkout_url` de un dominio `mercadopago.com(.xx)`, el pedido pasa a `paymentMethod = "mercadopago"`, se extiende la reserva de stock y el navegador se redirige.
- **Regreso:** `config.online.success_url/failure_url/pending_url` apuntan a `/checkout/success?orderId=…&token=…&pasarela=mercadopago`. Mercado Pago añade `order_id`; `checkPaymentStatus` consulta esa order (`GET /v1/orders/{id}`), exige que su `external_reference` sea el pedido de la URL y la aplica con `applyPaymentNotification`, igual que ePayco con `ref_payco`.
- **Webhook `POST /api/mercadopago/webhook`:** se configura en el panel (Configuración de Webhooks, evento «Order», URL `https://tiendaonestar.com/api/mercadopago/webhook`). Valida `x-signature` (`ts=…,v1=…`): HMAC-SHA256 en hex con `MERCADOPAGO_WEBHOOK_SECRET` sobre `id:<data.id en minúsculas>;request-id:<x-request-id>;ts:<ts>;` (las partes ausentes se omiten). Firma secreta ausente → 503; firma inválida → 401; eventos que no son `order` → 200 ignorado. Con firma válida no confía en el cuerpo: consulta la order a Mercado Pago (si no responde → 502 para que reintente) y aplica el resultado. Respuestas 2xx detienen los reintentos (cada 15 min).
- **Estados:** `processed` → aprobado (se compara `total_paid_amount` contra el total del pedido); `failed` → rechazado (cierra el pedido); `canceled`/`expired` → ese intento murió y se libera la reserva, el pedido sigue abierto; `created`, `action_required`, `processing` → pendiente. `refunded`/`charged_back` no tocan el pedido y quedan registrados para revisión manual. El id de la order de Mercado Pago queda en `Order.paymentReference`.
- **Pruebas:** con las credenciales de prueba y las tarjetas de prueba de Mercado Pago (titular `APRO` aprueba, `OTHE` rechaza). Si las credenciales de prueba no sirven para la API de Orders, se usa una cuenta de prueba vendedora con sus propias credenciales.
