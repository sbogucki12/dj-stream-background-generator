# Project Manifest — Psychedelic DJ TV Backdrop

## Current State
- **Phase:** M1 Scaffold — complete. Next: M2 Engine.
- **Architecture:** Approved 2026-11-27 (revision 2). See `docs/architecture.md`.
- **Decided Stack:** Vite 8 + TypeScript (strict) + **WebGL1 / GLSL ES 1.00** fragment shaders. 100% client-side, zero-backend, offline-capable.
- **Deployment:** Static build on Netlify (`netlify.toml`), viewed in an older LG Smart TV's built-in webOS browser.
- **Visual Strategy:** Procedural GLSL shaders only (no external APIs, no third-party image assets).
- **Copyright Policy:** Strict zero-copyright — all visuals are mathematically generated at runtime.
- **License:** MIT.

## Locked Decisions (2026-11-27)
- **Target device:** older LG webOS TV browser — old Chromium, weak GPU, no keyboard (Magic Remote only).
- **WebGL1 only.** Prelude uses `#ifdef GL_FRAGMENT_PRECISION_HIGH` → `highp`, else `mediump`; never refuse to start.
- **Time:** `u_time` starts at `0.0` on every preset activation. Variety comes from `u_seed`, params, and palettes. All periodic motion uses CPU-computed `u_phase` (`fract`, float64). Pinned presets self-crossfade at 1800 s (highp) or 120 s (mediump).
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

## Active Blockers
- None for M2.
- **Risk (verify on device in M4/M5):** old webOS lacks Screen Wake Lock; TV screensaver/auto power-off may need disabling in TV settings.
- **Risk:** the polyfill bundle is smoke-tested in a Node VM only; first real-device load test happens once M2 renders something.

## Milestones
| # | Milestone | Status |
|---|---|---|
| M1 | Scaffold: git init, Vite + TS, legacy build, hygiene files, README, netlify.toml | ✅ Done 2026-11-27 |
| M2 | Engine: WebGL1 context, ResourceRegistry, Clock, one test preset, context loss/restore | ⏭ Next |
| M3 | Director + crossfade + idle-frame program compile | Planned |
| M4 | 4–5 light/medium presets, palettes, controls, kiosk | Planned |
| M5 | Soak test on the TV (60 min, then 4 h) | Planned |

## Next Steps
1. M2: implement `engine/` (GLContext, ResourceRegistry, ShaderCompiler, RenderTarget, Renderer, Clock) and `config/config.ts`, with one light test preset and `Shift+L` context-loss recovery.
2. Deploy the M2 build to Netlify and load it on the LG TV as the first real-device check (legacy bundle + WebGL1 + reported fragment precision).

## Session Log
- **2026-11-27:** Locked architecture to 100% procedural WebGL/GLSL shaders. Scoped out external museum APIs to guarantee offline reliability and zero copyright exposure on TikTok Live.
- **2026-11-27:** Architecture approved (rev 2): retargeted to LG webOS browser — WebGL1, highp/mediump fallback, `u_time` from 0, render scale 0.5, light/medium tiers, Netlify, Magic Remote controls, no audio, MIT.
- **2026-11-27:** M1 scaffold complete. `git init` (branch `main`), Vite 8 + TS 7 strict, legacy-only ES5 build with post-build ES5 + CSP verification, `netlify.toml` with strict CSP, `.gitignore`, `.env.example`, `.gitattributes`, `.editorconfig`, `.nvmrc`, MIT LICENSE, README. `npm run build` passes. Not yet committed.
