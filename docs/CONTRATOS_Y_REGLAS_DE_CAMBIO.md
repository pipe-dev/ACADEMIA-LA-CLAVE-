# Reglas de Cambio Quirúrgico y Contratos Inviolables (AfinApp)

Este documento existe para evitar regresiones ("arreglar una cosa y dañar otras") al modificar el proyecto. Todo agente o desarrollador **debe leer la sección correspondiente antes de editar código**.

---

## 1. Protocolo Obligatorio de Edición (Touch-Only-What-Was-Asked)

1. **Alcance estrictamente limitado al pedido**:
   - Si el usuario pide corregir *X botón*, *X validación* o *X bug*, modifica **únicamente** ese punto y las dependencias directas estrictamente necesarias.
   - **Prohibido** reescribir módulos completos, refactorizar archivos vecinos, cambiar estilos/textos de UI no solicitados ni alterar mecánicas existentes "de paso".
2. **Prohibido cambiar reglas funcionales por suposición**:
   - Si un módulo ya tiene una mecánica establecida (como el metrónomo o el flujo de niveles), respétala salvo instrucción explícita del usuario. Ante ambigüedad, pregunta antes de alterar el comportamiento.
3. **Respaldo de invariantes con pruebas**:
   - Antes de dar por terminado un ajuste, ejecuta `npm run typecheck`, `npm test` y `npx eslint` sobre los archivos modificados.
   - No hacer `git commit` ni `git push` sin confirmación explícita cuando el usuario indique esperar pruebas.

---

## 2. Contratos Inviolables por Módulo

### 2.1 Niveles de Ritmo del Afinador (`src/components/rhythm/useRhythmEngine.ts`, `RhythmTriggers.tsx`, `rhythmScoring.ts`, `TunerRhythmView.tsx`)
- **Secuencia de fases**:
  1. Conteo inicial de 4 pulsos (`1..4`) + reproducción del patrón guía acompañado **en todo momento** por el metrónomo (`beatMs = (60 / bpm) * 1000`).
  2. Fase `'playing'`: el metrónomo continúa sonando de forma **continua e indefinida**. **JAMÁS** se debe cortar el ejercicio mediante un temporizador (`setTimeout` de ventana máxima / `exerciseWindowMs`).
- **Inicio y fin del turno del usuario**:
  - La evaluación corre **a partir de que el usuario da su primer golpe hasta que completa el último golpe requerido (`userTapsRef.current.length === pattern.length`)**. El usuario no está obligado a empezar en el pulso 0 al cambiar a `'playing'`.
- **Ente evaluador y cálculo de precisión**:
  - El **metrónomo** es el ente evaluador del ritmo y la precisión.
  - Cada toque mide el desfase `deviationMs = Math.abs(tapTime - Math.round(tapTime / beatMs) * beatMs)` frente **al pulso más cercano de cualquiera de los golpes del metrónomo** (anclado al mismo reloj monotónico `performance.now()` del metrónomo) y valida que el instrumento (`kick` = Bombo / `clap` = Palmas) coincida con el paso correspondiente de `pattern`.
  - **Monotonicidad**: entre menor sea `deviationMs` (más cerca del pulso del metrónomo), estrictamente mayor debe ser el puntaje (`0 ms = 100%`). Aprobar exige `>= 80%`.
- **Captura táctil**:
  - Los disparadores `BOMBO` y `PALMAS` en `RhythmTriggers.tsx` capturan el golpe en `onPointerDown` (con fallback `onClick` solo para teclado cuando `e.detail === 0` y atajos `←`/`A`, `→`/`D`) para no introducir retraso de liberación del dedo.
- **Protegido por**: `src/components/rhythm/__tests__/rhythmScoring.test.ts`.

### 2.2 Afinador Vocal, Octavas y Banco de Notas (`src/utils/vocalNotePool.ts`, `src/utils/pitchUtils.ts`, `src/utils/vocalRangeHelper.ts`, `src/utils/voicePlaybackService.ts`, `src/components/afinador/`)
- No alterar rangos físicos de grabaciones (`VOCAL_AUDIO_LIMITS`), espejo de octava ni desplazamiento de octava (`getOctaveDisplacement`) sin validar toda la batería:
  - `src/utils/__tests__/pitchUtils.test.ts`
  - `src/utils/__tests__/vocalNotePool.test.ts`
  - `src/components/vocal-range/__tests__/vocalRangeUtils.test.ts`
  - `src/utils/__tests__/vocalRangeHelper.test.ts`

### 2.3 Respiración, Vidas y Escudo (`src/components/breathing/`, `src/utils/livesEngine.ts`, `src/components/AuraShieldRing.tsx`)
- Mantener duraciones y lógica de recarga pasiva/compra protegidas por:
  - `src/components/breathing/__tests__/breathingEngine.test.ts`
  - `src/utils/__tests__/livesEngine.test.ts`
  - `src/components/__tests__/AuraShieldRing.test.ts`

### 2.4 Seguridad, Autenticación y Cloudflare D1 (`src/lib/authSession.ts`, `src/lib/adminAuth.ts`, `src/lib/jwt.ts`, `src/lib/securityService.ts`, `src/lib/userDb.ts`, `src/middleware.ts`, `next.config.ts`)
- Mantener fallos cerrados en producción (`JWT_SECRET`, `ADMIN_SECRET`), validación de sesión en rutas privadas, `Cache-Control: private, no-store`, encabezados CSP/CORS seguros y exclusión de `admin.html` / `data/` en bundles.
- Protegido por: `src/lib/__tests__/securityAndAuth.test.ts` y `scripts/security-remediation.test.ts`.
