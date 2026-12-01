-- Normaliza las UTM históricas de los visitantes igual que `readUtm()` desde
-- este cambio: minúsculas y espacios colapsados en source, medium, campaign y
-- utm_id. Sin esto `Cyber_Monday` y `cyber_monday` siguen siendo dos campañas
-- en el panel y el histórico queda partido.
--
-- utm_content y utm_term NO se tocan: pueden ser ids sensibles a mayúsculas.
-- Solo datos (sin DDL) e idempotente: correrla dos veces no cambia nada, y solo
-- reescribe las filas que de verdad cambian.
UPDATE "WebVisitor"
SET
  "utmSource"   = NULLIF(btrim(regexp_replace(lower("utmSource"),   '[[:space:]]+', ' ', 'g')), ''),
  "utmMedium"   = NULLIF(btrim(regexp_replace(lower("utmMedium"),   '[[:space:]]+', ' ', 'g')), ''),
  "utmCampaign" = NULLIF(btrim(regexp_replace(lower("utmCampaign"), '[[:space:]]+', ' ', 'g')), ''),
  "utmId"       = NULLIF(btrim(regexp_replace(lower("utmId"),       '[[:space:]]+', ' ', 'g')), '')
WHERE "utmSource"   IS DISTINCT FROM NULLIF(btrim(regexp_replace(lower("utmSource"),   '[[:space:]]+', ' ', 'g')), '')
   OR "utmMedium"   IS DISTINCT FROM NULLIF(btrim(regexp_replace(lower("utmMedium"),   '[[:space:]]+', ' ', 'g')), '')
   OR "utmCampaign" IS DISTINCT FROM NULLIF(btrim(regexp_replace(lower("utmCampaign"), '[[:space:]]+', ' ', 'g')), '')
   OR "utmId"       IS DISTINCT FROM NULLIF(btrim(regexp_replace(lower("utmId"),       '[[:space:]]+', ' ', 'g')), '');
