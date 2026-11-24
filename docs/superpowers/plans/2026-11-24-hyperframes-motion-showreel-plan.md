# HyperFrames Motion Showreel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build, animate, and render `publicidad/motionhyperframes.mp4` (1080x1920 @ 30 FPS, 59.413s) using the native HyperFrames framework (v0.9.88) with GSAP, incorporating the 4 user clips in their entirety with native audio, solid backgrounds, kinetic typing, and multi-track SFX.

**Architecture:** Project scaffolded inside `publicidad/hyperframes-ad/` following the official HyperFrames contract (`index.html` root mounting 6 sub-compositions with local GSAP timelines registered in `window.__timelines`). Media items in `assets/` with `data-has-audio="true"` on videos for native clip audio, and `<audio id="...">` for voiceover and SFX. Final MP4 rendered deterministically via `npx hyperframes render`.

**Tech Stack:** HyperFrames v0.9.88, GSAP 3.x, HTML5 Canvas/Video/Audio, FFmpeg.

## Global Constraints
- Target canvas: 1080 × 1920 (9:16 vertical).
- Frame rate: 30 FPS.
- Total duration: 59.413 seconds (exact match to `publicidad/gion1.mp4`).
- Output destination: `publicidad/motionhyperframes.mp4`.
- The 4 user clips must play their full length without truncation:
  - `academia.mp4` (10.70s): 7.2s to 17.9s.
  - `afinador.mp4` (7.19s): 27.0s to 34.2s.
  - `karaoke.mp4` (8.77s): 34.2s to 43.0s.
  - `respiracion.mp4` (7.66s): 43.0s to 50.66s.
- Backgrounds must be 100% solid flat colors (`#e11d48`, `#ffffff`, `#4648d4`, `#0f172a`, `#059669`).
- Safe zone: All critical text, mockups, and buttons must stay within `y=288px` to `y=1500px` and `x=80px` to `x=1000px`.

---

### Task 1: Initialize Project Scaffolding and Copy Media Assets

**Files:**
- Create: `publicidad/hyperframes-ad/package.json`
- Create: `publicidad/hyperframes-ad/assets/videos/academia.mp4`
- Create: `publicidad/hyperframes-ad/assets/videos/afinador.mp4`
- Create: `publicidad/hyperframes-ad/assets/videos/karaoke.mp4`
- Create: `publicidad/hyperframes-ad/assets/videos/respiracion.mp4`
- Create: `publicidad/hyperframes-ad/assets/audio/voiceover.mp4`
- Create: `publicidad/hyperframes-ad/assets/audio/sfx_track.wav`

**Interfaces:**
- Produces: `publicidad/hyperframes-ad/` directory with `assets/videos` and `assets/audio` populated.

- [ ] **Step 1: Scaffold hyperframes-ad project directories**
Create directories `publicidad/hyperframes-ad/assets/videos`, `publicidad/hyperframes-ad/assets/audio`, and `publicidad/hyperframes-ad/compositions`.

- [ ] **Step 2: Copy media assets into hyperframes-ad/assets/**
Copy `publicidad/academia.mp4`, `publicidad/afinador.mp4`, `publicidad/karaoke.mp4`, and `publicidad/respiracion.mp4` into `publicidad/hyperframes-ad/assets/videos/`.
Copy `publicidad/gion1.mp4` to `publicidad/hyperframes-ad/assets/audio/voiceover.mp4`.
Copy `publicidad/sfx_track_motion3.wav` to `publicidad/hyperframes-ad/assets/audio/sfx_track.wav`.

- [ ] **Step 3: Create package.json for HyperFrames configuration**
Write `publicidad/hyperframes-ad/package.json` with project metadata and script commands.

- [ ] **Step 4: Verify asset presence**
Run `Get-ChildItem publicidad/hyperframes-ad/assets -Recurse` to confirm all 4 clips and audio tracks exist.

- [ ] **Step 5: Commit scaffolding**
`git add docs/superpowers/plans/2026-11-24-hyperframes-motion-showreel-plan.md`
`git commit -m "docs: add hyperframes showreel implementation plan"`

---

### Task 2: Create Root Composition `index.html`

**Files:**
- Create: `publicidad/hyperframes-ad/index.html`

**Interfaces:**
- Consumes: Media in `assets/videos/` and `assets/audio/`.
- Produces: Root container mounting 6 composition scenes with declared tracks, dimensions (1080x1920), duration (59.413s), and audio bindings.

- [ ] **Step 1: Write root index.html**
Write `publicidad/hyperframes-ad/index.html` with:
- `data-width="1080"`, `data-height="1920"`, `data-duration="59.413"`.
- `<audio id="voiceover" src="assets/audio/voiceover.mp4" data-start="0" data-duration="59.413">`.
- `<audio id="sfx" src="assets/audio/sfx_track.wav" data-start="0" data-duration="59.413">`.
- 6 scene mount points with `data-composition-id` and `data-composition-src`.
- Global font imports and root styling.

- [ ] **Step 2: Verify index.html syntax with HyperFrames CLI**
Run `npx hyperframes check --json` in `publicidad/hyperframes-ad`.

---

### Task 3: Build Compositions for Scenes 1, 2, and 3

**Files:**
- Create: `publicidad/hyperframes-ad/compositions/scene1_dilema.html`
- Create: `publicidad/hyperframes-ad/compositions/scene2_revelacion.html`
- Create: `publicidad/hyperframes-ad/compositions/scene3_dolor.html`

**Interfaces:**
- Consumes: `assets/videos/academia.mp4`.
- Produces:
  - `scene1_dilema`: 0.0s – 7.2s, solid `#e11d48`, typing text with GSAP timeline.
  - `scene2_revelacion`: 7.2s – 17.9s, solid `#ffffff` & `#4648d4`, 3D phone mockup running full `academia.mp4` (10.70s) with `data-has-audio="true"`.
  - `scene3_dolor`: 17.9s – 27.0s, solid `#be123c`, needle oscillation & text slams.

- [ ] **Step 1: Write scene1_dilema.html**
Implement Scene 1 template with solid `#e11d48` background, CSS styling, typing text spans, and GSAP timeline registered in `window.__timelines["scene1_dilema"]`.

- [ ] **Step 2: Write scene2_revelacion.html**
Implement Scene 2 template with full `academia.mp4` video (10.70s) inside CSS phone frame, solid white-to-indigo transition, and GSAP timeline registered in `window.__timelines["scene2_revelacion"]`.

- [ ] **Step 3: Write scene3_dolor.html**
Implement Scene 3 template with solid `#be123c` background, text slams, out-of-tune needle, and GSAP timeline registered in `window.__timelines["scene3_dolor"]`.

- [ ] **Step 4: Check scenes with hyperframes lint**
Run `npx hyperframes lint` in `publicidad/hyperframes-ad`.

---

### Task 4: Build Compositions for Scenes 4, 5, and 6

**Files:**
- Create: `publicidad/hyperframes-ad/compositions/scene4_solucion.html`
- Create: `publicidad/hyperframes-ad/compositions/scene5_karaoke_precio.html`
- Create: `publicidad/hyperframes-ad/compositions/scene6_cta.html`

**Interfaces:**
- Consumes: `assets/videos/afinador.mp4`, `assets/videos/karaoke.mp4`, `assets/videos/respiracion.mp4`.
- Produces:
  - `scene4_solucion`: 27.0s – 34.2s, solid `#0f172a`, 3D phone mockup running full `afinador.mp4` (7.19s) with macro zoom and live singing audio.
  - `scene5_karaoke_precio`: 34.2s – 50.7s, solid `#071322` & `#1e1b4b`, running full `karaoke.mp4` (8.77s) and full `respiracion.mp4` (7.66s), with HUD scanner and price comparison.
  - `scene6_cta`: 50.7s – 59.4s, solid `#059669`, interactive WhatsApp CTA button and bouncing arrows.

- [ ] **Step 1: Write scene4_solucion.html**
Implement Scene 4 with full `afinador.mp4` video (7.19s), scale punch-in, and GSAP timeline registered in `window.__timelines["scene4_solucion"]`.

- [ ] **Step 2: Write scene5_karaoke_precio.html**
Implement Scene 5 with full `karaoke.mp4` video (8.77s) followed by full `respiracion.mp4` video (7.66s), price comparison strike-through, and GSAP timeline registered in `window.__timelines["scene5_karaoke_precio"]`.

- [ ] **Step 3: Write scene6_cta.html**
Implement Scene 6 with solid emerald `#059669` background, pulsing WhatsApp button, bouncing downward arrows, and GSAP timeline registered in `window.__timelines["scene6_cta"]`.

- [ ] **Step 4: Run hyperframes check across the complete project**
Run `npx hyperframes check --json` in `publicidad/hyperframes-ad`.

---

### Task 5: Render and Verify Final Output with HyperFrames

**Files:**
- Create: `publicidad/motionhyperframes.mp4`

**Interfaces:**
- Consumes: Complete HyperFrames composition in `publicidad/hyperframes-ad/`.
- Produces: High-definition MP4 file `publicidad/motionhyperframes.mp4`.

- [ ] **Step 1: Execute HyperFrames render**
Run `npx hyperframes render -o ../motionhyperframes.mp4` from `publicidad/hyperframes-ad/`.

- [ ] **Step 2: Inspect output specs with ffprobe**
Run `ffprobe -hide_banner publicidad/motionhyperframes.mp4` to confirm:
- Resolution: 1080x1920.
- Frame rate: 30 fps.
- Duration: 59.4s.
- Audio: Stereo / multi-channel mixed AAC.

- [ ] **Step 3: Verify user clips are unbroken**
Verify visually/diagnostically that all 4 clips played their full duration.
