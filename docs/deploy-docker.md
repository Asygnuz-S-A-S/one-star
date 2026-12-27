# Despliegue con Docker — One Star

Procedimiento vigente. La tienda se despliega como un contenedor Docker junto a
su propio PostgreSQL. No se usa ninguna plataforma serverless.

> Contexto y decisiones: `docs/architecture.md` (sección Despliegue).
> El razonamiento histórico sobre portabilidad está en `docs/plan-despliegue.md`,
> marcado como superado.

---

## Piezas

| Archivo | Para qué sirve |
|---|---|
| `Dockerfile` | Tres etapas: `deps`, `builder` y `runner`. La imagen final arranca `node server.js` sobre la salida `standalone` de Next. |
| `docker-compose.prod.yml` | Producción: servicios `db` y `app`, red interna `backend` sin salida a internet y red `frontend` para el proxy. |
| `docker-compose.yml` | Desarrollo: añade `migrate` (aplica migraciones y seed al levantar) y `adminer`. |
| `docker-entrypoint.sh` | Antes de arrancar la app valida las variables, sondea PostgreSQL con reintentos acotados y ejecuta `prisma migrate deploy`. |

La rama de despliegue es `develop`.

## Requisitos

- Docker y Docker Compose en el servidor.
- Un proxy inverso delante (Nginx, Caddy, Traefik) que termine TLS y apunte al
  puerto 3000 del servicio `app`. El contenedor no expone el puerto al exterior:
  usa `expose`, no `ports`.
- Un archivo `.env` junto al compose con las variables de `.env.example`.

## Variables obligatorias

`docker-compose.prod.yml` falla al levantar si falta alguna, con el mensaje
`X is required`. El inventario completo y comentado está en `.env.example`; las
que no pueden faltar son:

```bash
POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB
DATABASE_URL, DIRECT_URL
AUTH_SECRET, BETTER_AUTH_SECRET, BETTER_AUTH_URL
NEXT_PUBLIC_APP_URL
NEXT_PUBLIC_EPAYCO_PUBLIC_KEY, NEXT_PUBLIC_EPAYCO_TEST
EPAYCO_PRIVATE_KEY, EPAYCO_CUSTOMER_ID
SENTRY_DSN, NEXT_PUBLIC_SENTRY_DSN
RESEND_API_KEY, EMAIL_FROM
CRON_SECRET
```

Fotos (Cloudinary se deshabilitó en dic. 2026; las subidas van al Worker `fotos-onestar` de Cloudflare):

```bash
STORAGE_PROVIDER=cloudflare
FOTOS_BASE_URL=https://fotos-onestar.fotos-onestar.workers.dev
FOTOS_UPLOAD_SECRET=   # el mismo valor del secreto UPLOAD_SECRET del Worker; sin él, el admin no puede subir fotos
# CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET ya no son obligatorias
```

Opcionales (vacías = la función queda deshabilitada). Las claves van solo en el `.env`
del servidor, nunca en el repositorio:

```bash
ANTHROPIC_API_KEY, ANTHROPIC_MODEL            # chat de ventas con IA
NEXT_PUBLIC_GA_MEASUREMENT_ID                 # Google Analytics 4 (soporta runtime en .env o build)
NEXT_PUBLIC_GTM_ID                            # Google Tag Manager (soporta runtime en .env o build)
NEXT_PUBLIC_GOOGLE_ADS_ID                     # Google Ads (conversión y remarketing, soporta runtime o build)
NEXT_PUBLIC_CLARITY_ID                        # Microsoft Clarity (mapas de calor y sesiones, soporta runtime o build)
ASSISTANT_API_KEY, ASSISTANT_RATE_LIMIT_PER_MIN  # API del asistente de WhatsApp (n8n)
META_CATALOG_TOKEN                            # feed de catálogo /api/meta/catalogo: sin ella responde 404 (openssl rand -hex 32)
STOCK_SYNC_SECRET                             # stock desde archivo del ERP /api/integrations/stock-sync (n8n): sin ella responde 503 (openssl rand -hex 32)
SENDGRID_API_KEY
RESEND_WEBHOOK_SECRET                         # webhook de Resend (/api/resend/webhook): bajas y quejas de spam de campañas
GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
ADDI_ALLY_SLUG
ADDI_API_URL, ADDI_AUTH_URL, ADDI_AUDIENCE     # pago con Addi (AUDIENCE solo en staging)
ADDI_CLIENT_ID, ADDI_CLIENT_SECRET            # credenciales de operación
ADDI_CALLBACK_USER, ADDI_CALLBACK_PASSWORD    # credenciales de notificación (callback)
MERCADOPAGO_ACCESS_TOKEN                      # Mercado Pago Checkout Pro: sin ella no aparece la opción en el checkout
MERCADOPAGO_WEBHOOK_SECRET                    # clave secreta del webhook (evento "Order"); sin ella /api/mercadopago/webhook responde 503
MERCADOPAGO_MAX_INSTALLMENTS                  # opcional, tope de cuotas 1..36
ENVIA_API_URL, ENVIA_API_TOKEN, ENVIA_TRACKING_URL_TEMPLATE
LOGGRO_IVA_RATE
```

Tras cambiar el `.env`: `docker compose -f docker-compose.prod.yml up -d app` (no requiere reconstruir la imagen).

Las variables `NEXT_PUBLIC_*` se incrustan en el bundle **durante el build**, así
que cambiarlas exige reconstruir la imagen, no solo reiniciar el contenedor.

`DATABASE_URL` y `DIRECT_URL` apuntan al mismo PostgreSQL del contenedor `db`.

## Desplegar

```bash
git pull origin develop
docker compose -f docker-compose.prod.yml up -d --build
```

El entrypoint aplica las migraciones pendientes antes de arrancar. Si PostgreSQL
todavía no responde, reintenta según `DATABASE_STARTUP_MAX_ATTEMPTS` (12 por
defecto) esperando `DATABASE_STARTUP_RETRY_SECONDS` entre intentos.

Verificar que quedó arriba:

```bash
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f app
```

## Tareas programadas

Corren **dentro** de la aplicación, porque el proceso Node queda vivo entre
peticiones. Se programan en `src/instrumentation-node.ts`:

| Tarea | Cadencia |
|---|---|
| Sincronización con el ERP | despierta cada minuto; el vencimiento real lo decide `ErpSyncConfig` en PostgreSQL, configurable desde `/admin/integraciones` |
| Vencimiento de pedidos abandonados, leads y limpieza de `WebEvent` (`WEB_ANALYTICS_RETENTION_DAYS`, 180 d por defecto) | diaria, 07:30 en la zona horaria del contenedor |

No hace falta configurar nada fuera del contenedor. Los endpoints
`GET /api/cron/sync-erp` y `GET /api/cron/expire-orders` siguen disponibles por
si algún día se prefiere un disparador externo (crontab, EventBridge): piden
`Authorization: Bearer $CRON_SECRET`. Si se usa uno, hay que apagar el cron
interno con `DISABLE_INTERNAL_CRON=1` para no ejecutar la tarea dos veces.

## Migraciones

Las aplica el entrypoint con `prisma migrate deploy`. **Nunca** se ejecuta
`prisma migrate dev` contra producción, y el seed general tampoco corre allí:
inserta el catálogo de demostración.

Un cambio destructivo de esquema debe pasar por el procedimiento de expansión y
contracción descrito en `docs/architecture.md`; el gate
`scripts/check-migration-safety.ts` lo verifica en CI.

### Aprovisionamiento idempotente de marcas base

Para crear o verificar marcas iniciales requeridas (como New Balance y On) en un entorno existente sin ejecutar el seed de demostración completo (`prisma/seed-demo.ts`, que puede generar datos ficticios no deseados en producción/staging), use el script idempotente:

```bash
pnpm exec tsx scripts/ensure-brands.ts
```

Este script solo crea las marcas si aún no existen por slug, respetando los datos ya presentes.

## Copias de seguridad

Los datos viven en el volumen `onestar_pgdata`.

```bash
# Respaldo
docker compose -f docker-compose.prod.yml exec db \
  pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" > respaldo-$(date +%F).sql

# Restauración
cat respaldo.sql | docker compose -f docker-compose.prod.yml exec -T db \
  psql -U "$POSTGRES_USER" "$POSTGRES_DB"
```

## Volver atrás

Las imágenes anteriores siguen en el servidor. Para regresar a un commit previo:

```bash
git checkout <sha-anterior>
docker compose -f docker-compose.prod.yml up -d --build
```

Una migración ya aplicada **no** se revierte sola: si el commit anterior no
contempla el cambio de esquema, hay que restaurar el respaldo.

## Recuperación de acceso de Administrador en Emergencia (SQL)

> **Importante:** La imagen Docker de producción (`runner`) **no contiene** `scripts/create-admin.ts` ni el entorno de desarrollo (solo incluye el bundle compilado `standalone` de Next.js y Prisma para migraciones).
> Si un administrador pierde el acceso y no puede utilizar la recuperación autónoma por correo (`/admin/login` → "¿Olvidaste tu contraseña?"), se puede restablecer la contraseña mediante SQL directamente en el contenedor de base de datos.

### Procedimiento

1. En tu máquina de desarrollo local, ejecuta el script interactivo generador de SQL:

```bash
node scripts/admin-password-sql.cjs tu-correo@ejemplo.com
```

2. El script solicitará la nueva contraseña (mínimo 10 caracteres) leyéndola de forma segura sin eco en terminal, generará el hash bcrypt correspondiente (costo 10) e imprimirá la sentencia SQL `INSERT ... ON CONFLICT` sin almacenar ni mostrar la contraseña en texto claro.

3. En el servidor de producción, aplica el SQL generado en el contenedor `db`:

```bash
docker compose -f docker-compose.prod.yml exec -T db \
  psql -U "$POSTGRES_USER" "$POSTGRES_DB" << 'EOF'
-- Pega aquí el bloque SQL generado por scripts/admin-password-sql.cjs
EOF
```

La sentencia ejecutada:
- Inserta o actualiza el usuario en `AdminUser` asegurando `isActive = true`.
- Sincroniza la credencial en `ba_accounts` de Better Auth.
- Cierra todas las sesiones existentes en `ba_sessions` para obligar a un inicio de sesión fresco.
