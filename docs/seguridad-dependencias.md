# Seguridad de dependencias

> Estado al 26 de diciembre de 2026 — `pnpm audit --prod`: **0 críticas, 0 altas**, 14 moderadas (ver «Moderadas pendientes»). El CI falla solo desde `high`. La única excepción declarada es `picomatch` (parche local, ver «Parches locales»).

## Punto de partida y evolución

| Momento | Total prod | Altas | Moderadas | Bajas | Notas |
|---|---|---|---|---|---|
| Informe del 2 de septiembre de 2026 | 43 | 17 | — | — | Reporte inicial |
| Medición real al empezar | 54 | 25 | 25 | 4 | Auditoría base |
| Remediación del 3 de septiembre | 0 | 0 | 0 | 0 | Parches Next 16.2.12 y overrides iniciales |
| Revisión del 15 de octubre | 5 | 3 | 2 | 0 | Nuevos advisories en Next 16.2 y SheetJS |
| Remediación del 16 de octubre de 2026 | **0** | **0** | **0** | **0** | Next 16.4.2, SheetJS 0.20.3 CDN, Vitest 4.1.12 |
| Revisión del 16 de diciembre de 2026 | 17 | 1 (crítica) | 16 | 0 | 1 crítica nueva en `vite` (GHSA-p4f5-76q4-ffq7); corregida con override `~8.3.8`. Las 16 moderadas quedan por debajo del umbral del CI (`--audit-level=high`) |
| Revisión del 26 de diciembre de 2026 | 25 | 4 | 21 | 0 | Altas nuevas en `axios` (GHSA-6746-99mh-37fc), `better-auth` (GHSA-q747-mqgr-4gh7) y `domutils` (GHSA-42h4-gpjh-8xhf, GHSA-67qx-9g9r-35qr): el CI de los PR #216 y #217 fallaba |
| Remediación del 26 de diciembre de 2026 | 14 | **0** | 14 | 0 | `better-auth` 1.7.32, `sanitize-html` 2.18.2, overrides `axios` ^1.22.0, `domutils@4` ^4.1.2, `qs@6` ~6.16.1. Quedan 14 moderadas (ver «Moderadas pendientes») |

## Qué se actualizó directamente

| Paquete | De | A | Motivo |
|---|---|---|---|
| `next` | 16.2.12 | 16.4.2 | Parches a CVE-2026-94483 (SSRF en optimizador de imágenes), GHSA-2xp9-vwfh-vxw4 (AVIF RCE) y GHSA-vcvr-r3jv-pc5j (next/og RCE) |
| `@next/env` | 16.2.12 | 16.4.2 | Alineación con `next` |
| `eslint-config-next` | 16.2.12 | 16.4.2 | Alineación con `next` |
| `xlsx` | 0.18.5 | 0.20.3 | Reemplazo de paquete npm desatendido por distribución oficial CDN de SheetJS con integridad SHA-512 (CVE-2023-30533, CVE-2024-22363) |
| `vitest` | 4.1.10 | 4.1.12 | Corrección de GHSA-82fw-gwwq-j7x9 (Path traversal / Arbitrary File Read en @vitest/mocker) |
| `@vitest/coverage-v8` | 4.1.10 | 4.1.12 | Alineación con `vitest` |
| `sanitize-html` | ^2.17.5 | ^2.17.7 | Dependencia de runtime usada directamente por el código |
| `better-auth` | ^1.7.14 | ^1.7.16 (resuelve 1.7.32) | GHSA-q747-mqgr-4gh7 (alta). Las notas de 1.7.15–1.7.32 solo piden acción a quien usa `verifyEmail` de Email OTP o `adapter.delete` con `where` vacío; la tienda usa el adaptador de Prisma sin plugins, así que no le aplica |
| `sanitize-html` | ^2.18.1 | ~2.18.2 | GHSA-8g6g-w2rq-xcmc (moderada). Se fija a la línea 2.18 para no tomar 2.19.0, que cambia dependencias |

Cada actualización se verificó con `tsc`, `eslint`, la suite unitaria completa (144 suites / 1.211 tests) y auditoría de seguridad antes de integrarse.

## Overrides

Viven en `pnpm-workspace.yaml`, no en `package.json`: pnpm 10 dejó de leer el
campo `pnpm.overrides` del `package.json` y lo ignora en silencio salvo por un
aviso. No se utiliza `auditConfig.ignoreCves`; todas las vulnerabilidades de producción están remediadas por versión o override.

Cada override existe porque el paquete padre todavía **no** publica una versión
que incluya el parche. Se fijan por línea de major (`paquete@major`) donde
conviven varias, para no forzar a un consumidor a una API que no espera.

| Override | Llega por | Por qué no basta con actualizar el padre |
|---|---|---|
| `brace-expansion@1`, `brace-expansion@5` | `eslint`, `@typescript-eslint/parser`, `@sentry/nextjs` | Ambas líneas están instaladas a la vez; parches a GHSA-qhr7-859c-m2p7 y GHSA-6j4f-fj2g-mc7p en 1.1.21 y 5.0.12 |
| `browserslist` | `eslint-config-next` → `@babel/core` | El padre fija un rango anterior al parche |
| `deepmerge-ts` | `@prisma/config` | `@prisma/config` fija la versión exacta `7.1.5`; el parche solo existe en 8.x |
| `dompurify` | `@monaco-editor/react` → `monaco-editor` | Monaco empaqueta una versión anterior; parches a GHSA-p98j-92pf-mc4p (3.4.16) y GHSA-hrxw-jjj6-2g2j (3.5.0) |
| `fast-uri@3` | `@sentry/nextjs` → `webpack` → `ajv` | Cadena de cuatro niveles; parche a GHSA-hrr3-gc8f-f4qj en 3.1.8 |
| `js-yaml@4` | `eslint` → `@eslint/eslintrc` | El padre fija un rango anterior al parche |
| `nanoid@3` | `@tailwindcss/postcss` → `postcss` | El padre fija un rango anterior al parche |
| `postcss@8` | `next`, `@tailwindcss/postcss` | Dos rutas distintas con la misma línea vulnerable |
| `qs@6` | `epayco-sdk-node` → `superagent` | El SDK de ePayco no ha publicado la actualización. Desde el 26 dic 2026 en `~6.16.1` (GHSA-6pq8-jhm2-2vcw), sin pasar a 6.17 |
| `domutils@4` | `sanitize-html` → `htmlparser2` 12 | `htmlparser2` 12 pide `^4.0.2` y la versión bloqueada era 4.0.2, con dos altas (GHSA-42h4-gpjh-8xhf, GHSA-67qx-9g9r-35qr) y tres moderadas. 4.1.2 está dentro de su rango; se probó que `sanitize-html` 2.18.2 sigue quitando `<script>`, `on*` y `javascript:`. La copia `domutils@3` llega solo por `@types/sanitize-html` (tipos de desarrollo) y no entra en `--prod` |
| `sharp` | `next` (dependencia opcional) | Next declara `^0.34.5`, pero libvips solo queda parcheado en 0.35.x (0.35.5) |
| `axios` | `epayco-sdk-node` | Subdependencia desactualizada en el SDK de ePayco. Desde el 26 dic 2026 en `^1.22.0` (resuelve 1.23.0): GHSA-6746-99mh-37fc (alta) y GHSA-26pv-57r2-4g6r (moderada) |
| `follow-redirects` | `epayco-sdk-node` → `axios` | 1.16.1 vulnerable (GHSA-mrwp-f3q8-3g9p, high); fijada a ≥1.16.2 |
| `source-map-js` | `postcss` | Corrección transitiva a 1.2.2 |
| `vitest` | `better-auth` (peer/runtime dependency) | Asegura que `better-auth` resuelva Vitest 4.1.12 parcheado ante GHSA-82fw-gwwq-j7x9 |
| `vite` | `better-auth` → `vitest` | 8.3.0–8.3.6 vulnerables a GHSA-p4f5-76q4-ffq7 (crítica: el servidor de desarrollo expuesto en red permite ejecución remota). Fijada a `~8.3.8`, parche de la misma línea; 8.4.x se evitó por ser muy reciente y traer otro `rolldown` |

### Los dos overrides que merecen vigilancia

- **`sharp` 0.34 → 0.35.** Contradice el rango que declara Next
  (`optionalDependencies.sharp: ^0.34.5`), así que es el único que puede romperse
  con una actualización de Next. Se mantiene porque las CVE son de libvips
  (CVE-2026-33327, CVE-2026-33328, CVE-2026-35590, CVE-2026-35591) y solo están
  corregidas en 0.35.x. La API que consume el optimizador de imágenes de Next no
  cambió entre ambas líneas; se verificó con `next build` y con la suite E2E.
  **Al subir de versión de Next, comprobar si ya declara `^0.35` y retirar este
  override.**
- **`deepmerge-ts` 7 → 8.** Sobrescribe una versión fijada de forma exacta por
  `@prisma/config`. Se verificó que `prisma generate` sigue cargando
  `prisma.config.ts` correctamente. Solo se usa en tiempo de build y nunca con
  datos de terceros.

## Parches locales

Cuando un aviso **no tiene versión corregida publicada** y el arreglo ya existe
en el repositorio del paquete, se aplica como parche de pnpm (`patches/` y
`patchedDependencies` en `pnpm-workspace.yaml`). El Dockerfile copia `patches/`
antes de instalar. Cada parche tiene una prueba que falla si el parche se pierde.

| Paquete | Aviso | Arreglo aplicado | Prueba | Retirar cuando |
|---|---|---|---|---|
| `picomatch` 4.0.7 (todas las copias 4.x se fijan en 4.0.7 con el override `picomatch@4`) | GHSA-fc5q-39xc-vjpf: ReDoS con extglobs de una rama con comodín (`+(*a)`). Publicado como «sin parche» el 17 nov 2026. | `lib/parse.js` de micromatch/picomatch#254: quita la repetición exterior en vez de anidar cuantificadores. Medido: sin parche, 25 caracteres tardan ~380 ms y crece exponencialmente; con parche, 10.000 caracteres tardan ~3 ms. | `src/lib/__tests__/picomatch-patch.test.ts` (se resuelve por `@sentry/nextjs` → `@rollup/plugin-commonjs`, el camino de producción) | Salga `picomatch` >= 4.0.8: borrar el override, `patchedDependencies`, `patches/`, la prueba y la línea de `auditConfig.ignoreGhsas` |

Llega por `@sentry/nextjs` → `@rollup/plugin-commonjs` (compilación) y por
`vitest`/`vite` (pruebas). La tienda nunca pasa texto de clientes a `picomatch`.

`pnpm audit` compara versiones y no ve parches locales: por eso el aviso se
declara en `auditConfig.ignoreGhsas` **solo** mientras el parche y su prueba
existan.

## Moderadas pendientes (26 dic 2026)

Quedan 14 moderadas, todas con parche publicado y por debajo del umbral del CI
(`pnpm audit --prod --audit-level=high`). No se ignoran: van en un PR aparte
porque necesitan verificación con `next build`.

| Paquete | Llega por | Parche | Avisos |
|---|---|---|---|
| `next` 16.4.2 | directa | 16.4.5 (alinear `@next/env` y `eslint-config-next`) | 7: GHSA-7qx7-33qx-rqx2, GHSA-f3mh-rxg3-f5g2, GHSA-pc58-hwjq-p385, GHSA-rhh4-g77r-r9qj, GHSA-vc7v-qv4w-wrv8, GHSA-mfr8-8qww-v76h, GHSA-vvgp-ww4w-46vf |
| `glob`, `minimatch`, `semver` 6, `terser` | `@sentry/nextjs` → `@sentry/bundler-plugins` (solo compilación) | glob ≥13.0.7/14.0.6, minimatch ≥11.0.8, semver ≥6.3.2, terser ≥5.51.3 | 6 |
| `semver` 7 | `better-auth` → `vitest` → `@vitest/coverage-v8` (solo pruebas) | ≥7.8.6 | 1 |

## Cómo revisar esto en el futuro

```bash
pnpm audit
```

Al retirar un override, borrar su línea de `pnpm-workspace.yaml`, correr
`pnpm install` y `pnpm audit` para confirmar que el padre ya trae el parche.
