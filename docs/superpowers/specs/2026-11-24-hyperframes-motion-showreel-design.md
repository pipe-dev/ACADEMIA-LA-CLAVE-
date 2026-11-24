# Especificación de Diseño: Showreel Motion Graphics con HyperFrames (motionhyperframes.mp4)

**Fecha**: 2026-11-24  
**Proyecto**: AfinApp  
**Herramienta de Renderizado**: HyperFrames nativo (v0.9.88)  
**Destino de Salida**: `publicidad/motionhyperframes.mp4`  

---

## 1. Visión General y Objetivos
Crear un video publicitario de ritmo rápido, cinemático y de alta conversión publicitaria para Meta Ads, TikTok e Instagram Reels utilizando **exclusivamente la suite nativa de HyperFrames** (`npx hyperframes render`). El proyecto integrará sin cortes los 4 clips de video grabados desde el dispositivo móvil por el usuario, preservando sus pistas de audio reales, combinado con fondos 100% sólidos de alto contraste, tipografía cinética con efecto *typing*, animaciones GSAP y una mezcla multitrack de diseño sonoro.

---

## 2. Requisitos y Restricciones Estrictas

1. **Resolución y Formato**:
   * Lienzo: 1080 × 1920 (9:16 vertical nativo).
   * Cuadros por segundo: 30 FPS.
   * Duración total: 59.413 segundos (sincronizada milimétricamente con `publicidad/gion1.mp4`).
2. **Zona Segura (Regla de los Tercios)**:
   * Todo el contenido visible crítico (teléfono, textos de lectura, llamadas a la acción) debe situarse en la franja central comprendida entre `y=288px` y `y=1500px`, con margen lateral mínimo de 80px, cumpliendo la regla de zona segura de HyperFrames (`outside_safe_zone` para TikTok, Reels y Shorts).
3. **Reproducción Íntegra de los 4 Clips (Sin Cortes)**:
   * `academia.mp4` (10.70s): Reproducción completa del 100% de sus cuadros entre 7.2s y 17.9s.
   * `afinador.mp4` (7.19s): Reproducción completa del 100% de sus cuadros entre 27.0s y 34.2s.
   * `karaoke.mp4` (8.77s): Reproducción completa del 100% de sus cuadros entre 34.2s y 43.0s.
   * `respiracion.mp4` (7.66s): Reproducción completa del 100% de sus cuadros entre 43.0s y 50.66s.
4. **Preservación y Fusión de Audio Real**:
   * Cada elemento `<video>` en HyperFrames contendrá `data-has-audio="true"` para que el motor incluya el sonido original capturado (la voz del usuario afinando, los toques y la respiración).
   * La pista de voz `gion1.mp4` se montará como `<audio id="voiceover">`.
   * Los efectos de sonido adicionales (tecleo ASMR, campanas armónicas de afinación a 0 cents, *whooshes*, monedas, impactos sub-bass) se estructuran como pistas de audio en la composición.
5. **Fondos Sólidos Planos (Minimalismo Moderno)**:
   * Rosado Carmesí Sólido (`#e11d48` / `#be123c`): Escenas de dilema y quejas de clases tradicionales.
   * Blanco Puro Sólido (`#ffffff`): Escena de apertura y claridad de AfinApp.
   * Azul Índigo Sólido (`#4648d4` y `#0f172a`): Escenas tecnológicas del afinador y cursos.
   * Verde Esmeralda Sólido (`#059669` / `#10b981`): Escena final de cierre triunfal y WhatsApp CTA.

---

## 3. Arquitectura del Proyecto HyperFrames

Ubicación del proyecto: `publicidad/hyperframes-ad/`

```
publicidad/hyperframes-ad/
├── index.html                           # Raíz: variables, audio tracks y montaje de escenas
├── assets/
│   ├── audio/
│   │   ├── voiceover.mp3                # Locución principal (59.41s)
│   │   └── sfx/                         # Efectos: typing, whoosh, impact, coins, pitch_lock
│   └── videos/
│       ├── academia.mp4                 # Clip 1 del usuario (10.70s)
│       ├── afinador.mp4                 # Clip 2 del usuario (7.19s)
│       ├── karaoke.mp4                  # Clip 3 del usuario (8.77s)
│       └── respiracion.mp4              # Clip 4 del usuario (7.66s)
└── compositions/
    ├── scene1_dilema.html               # 0.0s – 7.2s
    ├── scene2_revelacion.html           # 7.2s – 17.9s (monta academia.mp4 completo)
    ├── scene3_dolor.html                # 17.9s – 27.0s
    ├── scene4_solucion.html             # 27.0s – 34.2s (monta afinador.mp4 completo)
    ├── scene5_karaoke_precio.html       # 34.2s – 50.7s (monta karaoke.mp4 y respiracion.mp4)
    └── scene6_cta.html                  # 50.7s – 59.4s (botón WhatsApp y remate)
```

---

## 4. Estructura de Escenas y Timelines GSAP

### Escena 1: `scene1_dilema.html` (0.0s – 7.2s | Duración: 7.2s)
* **Fondo**: Sólido `#e11d48`.
* **Elementos**:
  * `0.0s - 2.6s`: `¿QUÉ ES MEJOR?` y `¿PAGAR CARÍSIMO?` animándose letra por letra con efecto typing y cursor parpadeante, contador de dinero ascendente a `$350.000 COP / MES`.
  * `2.6s - 5.0s`: `CLASES ABURRIDAS` ➔ `DONDE AVANZAS LENTO...` con barra de progreso bloqueada en 12%.
  * `5.0s - 7.2s`: `Y TE TOCA CUMPLIR HORARIO 🔒` con tarjeta fija "MARTES 7:00 PM".
* **Timeline GSAP**: `window.__timelines["scene1"] = gsap.timeline({ paused: true })`.

### Escena 2: `scene2_revelacion.html` (7.2s – 17.9s | Duración: 10.70s)
* **Fondo**: Sólido `#ffffff` (7.2s – 12.0s) transicionando a `#4648d4` (12.0s – 17.9s).
* **Video**: `<video id="video-academia" class="clip" data-start="0" data-duration="10.70" data-has-audio="true" src="assets/videos/academia.mp4">`.
* **Mockup**: Marco de smartphone CSS con esquinas redondeadas (`border-radius: 44px`), notch y sombra de gota.
* **Textos**:
  * `0.0s - 3.5s`: `O TENER EL CURSO COMPLETO` ➔ `AFINAPP • CANTO INTERACTIVO` en azul índigo sobre fondo blanco.
  * `3.5s - 10.7s`: `CON AFINADOR PROFESIONAL Y RESPIRACIÓN` en blanco puro sobre fondo índigo.

### Escena 3: `scene3_dolor.html` (17.9s – 27.0s | Duración: 9.1s)
* **Fondo**: Sólido `#be123c`.
* **Elementos**:
  * `17.9s - 21.2s`: `PAGAS UN DINERAL` con estampilla `$320.000 / MES` y monedas cayendo.
  * `21.2s - 24.3s`: `¿ESTÁS DESAFINANDO?` con medidor de afinación oscilando erráticamente en `+45 CENTS ❌`.
  * `24.3s - 27.0s`: `¡PERDISTE LA CLASE!` con estampilla roja gigante de advertencia.

### Escena 4: `scene4_solucion.html` (27.0s – 34.2s | Duración: 7.19s)
* **Fondo**: Sólido `#0f172a`.
* **Video**: `<video id="video-afinador" class="clip" data-start="0" data-duration="7.19" data-has-audio="true" src="assets/videos/afinador.mp4">`.
* **Mockup y Cámara**: Zoom macro GSAP (`scale: 1.35`) hacia el centro de la pantalla mostrando en vivo la esfera del afinador y escuchando la voz real afinando notas.
* **Textos**: `AFINADOR EN TIEMPO REAL` ➔ `PRECISIÓN QUIRÚRGICA (0 CENTS)`.

### Escena 5: `scene5_karaoke_precio.html` (34.2s – 50.7s | Duración: 16.5s)
* **Fondo**: Sólido `#071322` (34.2s – 43.0s) a `#1e1b4b` (43.0s – 50.7s).
* **Videos**:
  * `<video id="video-karaoke" class="clip" data-start="0" data-duration="8.77" data-has-audio="true" src="assets/videos/karaoke.mp4">` (de 34.2s a 43.0s).
  * `<video id="video-respiracion" class="clip" data-start="8.8" data-duration="7.66" data-has-audio="true" src="assets/videos/respiracion.mp4">` (de 43.0s a 50.66s).
* **Textos y Gráficos**:
  * Escáner láser HUD sobre el karaoke: `KARAOKE INTELIGENTE (ESCANEA COMO POLÍGRAFO)`.
  * `DIPLOMA OFICIAL AL TERMINAR`.
  * Tarjeta comparativa de precios: `1 CLASE PRESENCIAL: $80.000 COP` tachada vs. `AFINAPP TODO INCLUIDO: ¡POR MENOS DE 1 CLASE!`.

### Escena 6: `scene6_cta.html` (50.7s – 59.4s | Duración: 8.71s)
* **Fondo**: Sólido `#059669`.
* **Elementos**:
  * `TÚ EMPIEZAS HOY MISMO` en tipografía kinetic blanca de 94px.
  * Botón interactivo de **WhatsApp** en blanco puro y verde con icono de teléfono y texto: `MÁNDAME UN WHATSAPP • TE PASO EL ACCESO DIRECTO HOY MISMO`.
  * Flechas rebotando rítmicamente (`▼  ▼  ▼`) con GSAP `yoyo: true`.
  * Insignia de cierre: `🔒 PAGO 100% SEGURO • SIN MENSUALIDADES`.

---

## 5. Verificación y Renderizado
1. **Validación de la Composición**:
   ```bash
   npx hyperframes check --json
   ```
2. **Previsualización en Vivo**:
   ```bash
   npx hyperframes preview
   ```
3. **Renderizado Final en MP4**:
   ```bash
   npx hyperframes render -o publicidad/motionhyperframes.mp4
   ```
4. **Verificación de Salida**:
   Comprobación con `ffprobe` de que `publicidad/motionhyperframes.mp4` tiene resolución 1080x1920, 30 FPS, audio estéreo nítido y duración de 59.41s.
