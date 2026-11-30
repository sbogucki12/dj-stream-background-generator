# Project Manifest — DJ Stream Background Generator

## Current State
- **Phase:** M4 complete and **verified on the LG TV**. Pre-launch hardening pass done (2026-11-30). Next: push to GitHub, deploy to Netlify, then the M5 soak test.
- **Repository:** `https://github.com/sbogucki12/dj-stream-background-generator` (remote `origin`). The npm package name is `dj-stream-background-generator`; the local folder may still be called `dj_stream_background`.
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

## M4 Implementation Notes
- **Five presets:** Radial Bloom (light), Liquid Mirror (light), Kaleido Mandala (medium), Neon Tunnel (light), Nebula Flow (medium).
  - All centered or mirrored for the 9:16 crop.
  - Motion is fully `u_phase`-periodic.
  - No textures, fixed-count loops only.
  - Neon Tunnel was redesigned after a review screenshot showed it too dark and sparse (now checkered walls + denser rings).
- **Palettes:** 8 cosine families (rainbow, neon, electric, vapor, acid, ocean, sunset, toxic), plus per-activation phase jitter and a random RGB role rotation. `c` stays integer-valued (1-periodic palette).
- **Director:** `requestReseed()` (`C`/Yellow) crossfades into the same preset with a new seed (new palette and params).
- **QualityGovernor:** 4 levels (×1, ×0.8, ×0.66 render scale, then freeze-outgoing). Fast downgrade (EMA > 22 ms for 3 s), slow upgrade (< 18 ms for 30 s), anti-oscillation lock. Applied only between fades. On by default; `?governor=0` disables it.
- **Kiosk:**
  - Fullscreen on `F` / OK (13) / click, with a `webkitRequestFullscreen` fallback and a 400 ms debounce.
  - Wake lock, feature-detected and re-acquired on visibility.
  - Pointer auto-hide after 3 s.
- **HUD:** moved bottom-left because the TV address bar clipped the top line. New `quality`, `kiosk` and `palette` fields. Debug mode logs `[dj] perf: …` to the console every 30 s.
- **Steady-state GL objects with 5 presets:** `buf 1, prog 6, tex 2, fbo 2`. This is the M5 leak baseline.
- **Bundle:** entry 55 kB + polyfills 97 kB (ES5, ~55 kB gzipped).

## Pre-launch Hardening (2026-11-30)
- **`npm audit`:** 0 vulnerabilities, both prod and dev. There are no runtime dependencies; all devDependencies are build-time only.
- **Config hardening (`src/config/config.ts`):**
  - The query is parsed into a prototype-less map, capped at 32 pairs.
  - Numbers must be plain decimals and in range; hex, `Infinity` and empty values are now rejected.
  - `seed` must be digits only.
  - `preset` is lower-cased and must match `/^[a-z0-9-]{1,64}$/`.
  - Echoed values are truncated to 64 characters.
  - Tested with prototype-pollution keys, a 400 kB query, an XSS payload in `?preset`, out-of-range values, hex and malformed escapes. All were rejected or clamped; `Object.prototype` stayed untouched.
- **Kiosk:** the wake-lock request is guarded against concurrent requests. It catches a synchronous throw, and releases a lock granted after `dispose()`.
- **Debug API:** `setSelfCrossfadeAfter` rejects NaN, Infinity and values under 1 s.
- **Sink audit:** there are no `innerHTML`, `insertAdjacentHTML`, `document.write`, `eval` or `new Function` calls in `src/`. HUD text uses `textContent`. Every Fullscreen and Wake Lock promise has a rejection handler. Every timer is cleared on dispose, and the only growing array (Director history) is capped at 16.
- **Unused exports:** 21 exported constants and types are referenced only inside their own module, for example `PREWARM_LEAD_SECONDS` and `KEY`. They were kept on purpose as documented tunables; there is no dead code. `noUnusedLocals` and `noUnusedParameters` are on.
- **Build:** `npm run build` passes `tsc` (strict, both projects), `legacy-es5` and `verify-csp` (the CSP hash is unchanged). Headless Chrome boots the production bundle under the Netlify CSP with no errors.
- **Not possible:** a `file://` launch of `dist/index.html` is unsupported, because the `crossorigin` module loader is blocked. For offline use, serve the build over the LAN with `npm run preview`. See the architecture doc §10.3 for the Service Worker plan.

## Active Blockers
- None for M5.
- **TV calibration (2026-11-27, M4):** `webgl highp`, **Mali-G52**, canvas 1536×856, target 768×428 (×0.5). **59 fps (16.9 ms) even mid-crossfade**; QualityGovernor holds L0/3 (EMA 17.1 ms). All 5 presets `ok`, GL objects `1/6/2/2`, 0 losses. Fullscreen works via the remote. Wake lock reports `unsupported` (expected), so keep the TV screensaver off.
- **Risk (verify on device in M4/M5):** old webOS lacks Screen Wake Lock; TV screensaver/auto power-off may need disabling in TV settings.
- **Untested path:** the `mediump` fallback cannot be forced on desktop GPUs; it is first exercised on a device that lacks fragment highp.

## Milestones
| # | Milestone | Status |
|---|---|---|
| M1 | Scaffold: git init, Vite + TS, legacy build, hygiene files, README, netlify.toml | ✅ Done 2026-11-27 |
| M2 | Engine: WebGL1 context, ResourceRegistry, Clock, one test preset, context loss/restore | ✅ Done 2026-11-27 (desktop-verified) |
| M3 | Director + crossfade + idle-frame program compile | ✅ Done 2026-11-27 (desktop-verified) |
| M4 | 4–5 light/medium presets, palettes, controls, kiosk | ✅ Done 2026-11-27 (verified on LG TV) |
| M5 | Soak test on the TV (60 min, then 4 h) | ⏭ Next |

## Next Steps
1. `git push -u origin main`, then connect Netlify (README → "Deployment (Netlify)").
2. M5 soak test on the TV from the Netlify URL: 60 min, then 4 h, with `?debug=1`. Track:
   - `gl objs` (must stay `1/6/2/2`)
   - the 30 s perf log (fps, frame EMA, quality level)
   - the uptime counter
   - visual quality after 4 h (no stutter from time-precision loss)
   - Full protocol and pass criteria: `docs/architecture.md` §10.2.
3. Optional: add a Service Worker for offline reloads (`docs/architecture.md` §10.3).
4. Optional: add more presets (`docs/architecture.md` §10.1).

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
- **2026-11-27:** M3 committed as `b63dee9`. The user verified M3 on the LG TV (`?debug=1&cycle=6&fade=3`): smooth transitions, no black flashes, clean 9:16 framing. TV HUD: `webgl highp`, Mali-G52, 1536×856 canvas / 768×428 target, GL objects `1/3/2/2`, 0 losses. fps unreadable (HUD top clipped by the address bar).
- **2026-11-27:** M4 complete: 3 new presets (Kaleido Mandala, Neon Tunnel, Nebula Flow), palette families, new-palette action, QualityGovernor with freeze-outgoing, Kiosk (fullscreen/wake lock/cursor), full controls, HUD moved bottom-left plus a console perf log. Verified in headless Chrome on the production bundle:
  - All 5 presets compile and render with no errors.
  - ~4,400 frames of cycling (`?cycle=5&fade=2&seed=42`) with 0 black frames; the largest brightness jump at a state edge was 0.38/255. This included a palette reseed, a forced L2 render-scale change, and crossfades at L3 freeze-outgoing (min brightness 56.9 vs 52.8 in hold).
  - Governor stress test (1920×1080, scale 1.0, Nebula Flow): auto-stepped L0→L1→L2→L3, then held.
  - GL objects `1/6/2/2`. Cursor auto-hide works. Fullscreen untestable headless (refused gracefully).
- **2026-11-27:** M4 verified on the LG TV in fullscreen: 59 fps (16.9 ms) during a live crossfade (liquid-mirror → kaleido-mandala), governor L0/3 (EMA 17.1 ms) at ×0.5, all 5 programs ok, `1/6/2/2`, 0 losses. Fullscreen works; wake lock reported unsupported, handled gracefully.
- **2026-11-30:** Pre-launch hardening and documentation pass:
  - README rewritten to lead with the core value (TV-GPU rendering, offline after load, zero copyrighted media).
  - Config input validation hardened and wake-lock race fixed (see "Pre-launch Hardening").
  - `npm audit` clean.
  - Package renamed to `dj-stream-background-generator`, with `repository`, `homepage` and `bugs` fields added.
  - `docs/architecture.md` §7 (validation table) and §10 (extension guide: presets, M5 soak protocol, Service Worker plan) added.
  - Remote `origin` set to the GitHub repo.
  - Not yet pushed.
