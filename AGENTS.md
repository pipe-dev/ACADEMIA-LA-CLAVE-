<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Reglas Inviolables del Proyecto (AfinApp)

Antes de modificar cualquier módulo de la aplicación, lee [docs/CONTRATOS_Y_REGLAS_DE_CAMBIO.md](docs/CONTRATOS_Y_REGLAS_DE_CAMBIO.md):
- **Ediciones estrictamente quirúrgicas**: toca únicamente el archivo, botón o función solicitada. No reescribas archivos ni cambies mecánicas existentes que no se pidieron.
- **Ritmo (`useRhythmEngine`, `RhythmTriggers`, `rhythmScoring`)**: el metrónomo suena continuo e indefinido en `'playing'` sin corte por timer; evalúa desde el primer golpe del usuario hasta el último (`pattern.length` golpes) midiendo la desviación de cada golpe frente al pulso más cercano del metrónomo.
- **Verificación obligatoria**: tras cualquier cambio ejecuta `npm run typecheck`, `npm test` y `npx eslint` sobre los archivos modificados. No hagas `push` sin aprobación del usuario si pidió probar primero.
