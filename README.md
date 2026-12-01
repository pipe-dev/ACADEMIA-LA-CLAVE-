# AfinApp — Academia Musical La Clave

Aplicación web/PWA de entrenamiento vocal, afinación cromática, ritmo y práctica con pistas interactivas construida con Next.js App Router, Tailwind CSS y Cloudflare Workers + Cloudflare D1 (`@opennextjs/cloudflare`).

## Desarrollo local

```bash
npm install
npm run dev
```

Copia `.env.example` a `.env.local` y configura tus credenciales locales (`JWT_SECRET`, `ADMIN_SECRET`, `IMGBB_API_KEY` y opcionalmente `CLOUDFLARE_D1_*`). Sin variables de D1 en desarrollo local, la app utiliza persistencia local en `data/afinapp_db.json`.

## Base de datos (Cloudflare D1)

El esquema relacional canónico vive en `d1/schema.sql`:

```bash
npx wrangler d1 execute afinapp-db --file=./d1/schema.sql --remote
```

## Verificación y despliegue

- `npm run typecheck` — Verificación estricta de TypeScript (`tsc --noEmit`)
- `npm test` — Ejecuta la suite de pruebas unitarias (`npm run test:unit`)
- `npx eslint src` — Linting de código fuente
- `npm run cloudflare:build` — Empaquetado OpenNext para Cloudflare Workers
