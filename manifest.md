# Project Manifest — Psychedelic DJ TV Backdrop

## Current State
- **Phase:** M3 Director + crossfade — complete (desktop-verified; awaiting on-device check). Next: M4 presets + kiosk.
- **Architecture:** Approved 2026-11-27 (revision 2). See `docs/architecture.md`.
- **Decided Stack:** Vite 8 + TypeScript (strict) + **WebGL1 / GLSL ES 1.00** fragment shaders. 100% client-side, zero-backend, offline-capable.
- **Deployment:** Static build on Netlify (`netlify.toml`), viewed in an older LG Smart TV's built-in webOS browser.
- **Visual Strategy:** Procedural GLSL shaders only (no external APIs, no third-party image assets).
- **Copyright Policy:** Strict zero-copyright — all visuals are mathematically generated at runtime.
- **License:** MIT.

## Locked Decisions (2026-11-27)
- **Target device:** older LG webOS TV browser — old Chromium, weak GPU, no keyboard (Magic Remote only).
- **WebGL1 only.** Prelude uses `#ifdef GL_FRAGMENT_PRECISION_HIGH` → `highp`, else `mediump`; never refuse to start.
- **Time:** `u_time` starts at `0.0` on every preset activation. Variety comes from `u_seed`, params, and palettes. All periodic motion uses CPU-computed `u_phase` (`fract`, float64). Long holds self-crossfade at 1800 s (highp) or 120 s (mediump) of preset-local time.
- **Defaults:** `VITE_RENDER_SCALE=0.5`, `VITE_DPR_CAP=1`, `VITE_MAX_TIER=medium` (light/medium presets only).
- **Controls:** Space/→ next, ← prev, F fullscreen, P pause cycling, H HUD, Shift+L context-loss test (debug). Magic Remote: click canvas = fullscreen, OK/arrows, color keys. Uses `keyCode` (old Chromium lacks `KeyboardEvent.key`).
- **Auto-start** on page load with zero interaction. No audio reactivity, no microphone, no permission prompts.
- **Feature detection** for `navigator.wakeLock`, Fullscreen (`requestFullscreen` / `webkitRequestFullscreen`), `WEBGL_lose_context`; failures are silent no-ops.

## Build & Compatibility Notes (discovered in M1)
- webOS 3.x–4.x ship Chromium 38–53, which predate ES modules (Chromium 61). A module-only Vite build would be a blank page.
- **Production ships only the legacy bundle** (`@vitejs/plugin-legacy`, `renderModernChunks: false`, `targets: chrome >= 38`) to all browsers: identical code on desktop and TV, and avoids the modern-detection `import 'data:…'` script that a strict CSP blocks.
- Vite 8's default oxc minifier and the bundler's CommonJS wrapper re-introduce ES2015 syntax (template literals, arrows) into legacy chunks. Fix: `build.minify: 'terser'` + `scripts/legacy-es5.mjs` (Babel downlevel to ES5, then AST check that fails the build on any ES2015+ syntax).
- CSS lives in `public/style.css` (linked directly) because legacy builds inject CSS via `<style>`, which CSP `style-src 'self'` blocks.
- CSP pins the single inline loader script's sha256; `scripts/verify-csp.mjs` fails the build if the hash drifts (e.g. after a plugin upgrade). `'unsafe-inline'` is a CSP1 fallback ignored by hash-aware browsers.
- `build.target` is not set: plugin-legacy overrides it. Effective shipped syntax is ES5 (stricter than the originally requested es2017).

## M2 Implementation Notes
- Engine pipeline: preset → RenderTarget A (render scale) → composite (mix, fade, dither) → canvas. Target B is allocated now for M3's crossfade.
- Steady-state GL objects: `buf 1, prog 2, tex 2, fbo 2`. This is the leak baseline for M5; it rises by +1 program per extra preset.
- On context loss the rAF loop keeps running (clock continues) and skips GL. Resources are rebuilt from registry recipes, then a 0.6 s fade-in.
- Watchdog replaces the `<canvas>` if no restore arrives within 3 s. Debug keys: `Shift+L`/Blue (lose + restore), `Shift+K` (lose, no restore).
- Debug API `window.__dj` (`caps()`, `counts()`, `stats()`, `loseContext(ms|null)`) exists only when debug is on (default in dev; `?debug=1` in prod).
- `npm run preview` serves Netlify's CSP and security headers (parsed from `netlify.toml`), so CSP issues surface locally.
- Config URL params are parsed manually (no `URLSearchParams` before Chromium 49).
- `vite.config.ts` is type-checked via `tsconfig.node.json` (Node types), so browser code stays on lib ES2017 + DOM.
- Bundle sizes: entry 32 kB + polyfills 97 kB (ES5, ~47 kB gzipped total).

## M3 Implementation Notes
- `director/Director.ts`: HOLD → PREWARM (5 s lead) → CROSSFADE → HOLD. Pure TS; talks to the engine only via `ProgramProvider`. A fade starts only once the incoming program is ready (zero-black-frame contract).
- Auto fade = `fadeSeconds` (quintic smootherstep). Manual skip = 2 s fade. Skips during a fade are queued (never cut short). `←` uses a 16-entry history. `P` pauses auto-cycling; skips still work.
- Self-crossfade restarts `u_time` with the same seed/palette/params when preset-local time exceeds the precision threshold; it fires whenever needed (paused or very long cycles).
- `director/Playlist.ts`: seeded shuffle bag, no back-to-back repeats, failed presets disabled for the session. `?seed=N` reproduces the entire sequence.
- Programs: first compiled synchronously at boot; the rest one per frame via a compile queue, never during a crossfade. Registry gained `deferred` resources + `ensureBuilt()`.
- Second preset: **Liquid Mirror** (light): mirrored sine domain-warp plasma.
- Steady-state GL objects with 2 presets: `buf 1, prog 3, tex 2, fbo 2` (= 1 composite + N presets programs).
- Controls wired: Space/→ next, ← prev, P/Red pause, H/Green HUD. Fullscreen and remote OK remain for M4.
- Debug API added: `__dj.director()`, `next()`, `prev()`, `pause()`, `setSelfCrossfadeAfter(s)`.
- Bundle: entry 44 kB + polyfills 97 kB (ES5, ~51 kB gzipped).

## Active Blockers
- None for M4.
- **Still needed from the TV:** the HUD's `gl` precision line, `gpu` string, and fps (steady and during a crossfade, which renders two presets) at render scale 0.5. M2 was confirmed working on the TV, but these numbers weren't recorded. They set the M4 preset complexity budget, and tell us whether the freeze-outgoing fallback is needed.
- **Risk (verify on device in M4/M5):** old webOS lacks Screen Wake Lock; TV screensaver/auto power-off may need disabling in TV settings.
- **Untested path:** the `mediump` fallback cannot be forced on desktop GPUs; it is first exercised on a device that lacks fragment highp.

## Milestones
| # | Milestone | Status |
|---|---|---|
| M1 | Scaffold: git init, Vite + TS, legacy build, hygiene files, README, netlify.toml | ✅ Done 2026-11-27 |
| M2 | Engine: WebGL1 context, ResourceRegistry, Clock, one test preset, context loss/restore | ✅ Done 2026-11-27 (desktop-verified) |
| M3 | Director + crossfade + idle-frame program compile | ✅ Done 2026-11-27 (desktop-verified) |
| M4 | 4–5 light/medium presets, palettes, controls, kiosk | ⏭ Next |
| M5 | Soak test on the TV (60 min, then 4 h) | Planned |

## Next Steps
1. On-device check of M3 on the LG TV (README → "What to verify (M3)"). Record precision, GPU string, and fps during hold and during a crossfade.
2. M4:
   - 2–3 more light/medium presets (kaleidoscope mandala, neon tunnel, fluid noise).
   - Kiosk module: fullscreen on `F`/click, `webkitRequestFullscreen` fallback, wake lock, cursor hide.
   - Remote OK key.
   - QualityGovernor (render-scale steps + freeze-outgoing) if the TV fps calls for it.

## Session Log
- **2026-11-27:** Locked architecture to 100% procedural WebGL/GLSL shaders. Scoped out external museum APIs to guarantee offline reliability and zero copyright exposure on TikTok Live.
- **2026-11-27:** Architecture approved (rev 2): retargeted to LG webOS browser — WebGL1, highp/mediump fallback, `u_time` from 0, render scale 0.5, light/medium tiers, Netlify, Magic Remote controls, no audio, MIT.
- **2026-11-27:** M1 scaffold complete. `git init` (branch `main`), Vite 8 + TS 7 strict, legacy-only ES5 build with post-build ES5 + CSP verification, `netlify.toml` with strict CSP, `.gitignore`, `.env.example`, `.gitattributes`, `.editorconfig`, `.nvmrc`, MIT LICENSE, README. `npm run build` passes. Committed as `c591808`.
- **2026-11-27:** M2 engine complete. Verified in headless Chrome (SwiftShader, WebGL1, highp), on both `npm run dev` and `npm run preview`. The preview run used the production ES5/SystemJS bundle under the Netlify CSP. Results: renders the centered Radial Bloom with zero CSP violations and zero exceptions; 3 forced context losses (restore ~1010 ms, watchdog canvas replacement ~3020 ms, `Shift+L` keypress); GL object counts returned to `1/2/2/2` after each. Added favicon (fixes a 404) and a bfcache `pageshow` reload.
- **2026-11-27:** M2 committed as `af96fd6`. The user confirmed the M2 production preview runs on the LG webOS TV (HUD values not recorded yet).
- **2026-11-27:** M3 complete. Director state machine, Playlist, prewarm with idle-frame compilation, double-buffered crossfade, self-crossfade, next/prev/pause controls, and a second preset (Liquid Mirror). Verified in headless Chrome on both preview (ES5 bundle under the Netlify CSP) and dev, using `?cycle=6&fade=3&seed=42`:
  - Per-frame brightness sampling over ~2,800 frames found **0 black or dim frames**, with brightness continuous across every crossfade boundary (largest change 0.2/255).
  - Exercised 9 transitions, including skip, queued skip, previous, 3 self-crossfades while paused, and a context loss mid-fade.
  - GL objects stayed at `1/3/2/2`, with no exceptions and no CSP violations.
