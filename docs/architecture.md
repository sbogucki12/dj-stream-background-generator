# Architecture — DJ Stream Background Generator

Status: **Approved** (2026-11-27), revision 2 — retargeted to LG webOS TV browser.

## 0. Target platform

| Aspect | Decision |
|---|---|
| Hosting | Static build deployed to Netlify |
| Playback | Older LG Smart TV, built-in webOS browser (old Chromium, weak GPU) |
| Input | No keyboard. LG Magic Remote (pointer click + arrow/OK/color keys). Keyboard bindings still work on desktop for development |
| Graphics API | **WebGL1 / GLSL ES 1.00** (no WebGL2 features) |
| JS target | **Legacy-only ES5 bundle** (SystemJS + core-js) via `@vitejs/plugin-legacy`, `renderModernChunks: false`, `targets: chrome >= 38` — shipped to all browsers |
| Defaults | `VITE_RENDER_SCALE=0.5`, `VITE_DPR_CAP=1`, `VITE_MAX_TIER=medium` |
| Audio | Out of scope. No microphone, no permission prompts of any kind |
| License | MIT |

**Why legacy-only:** webOS 3.x–4.x ships Chromium 38–53. ES modules (`<script type="module">`) arrived in Chromium 61, so a module-only build would render a blank page on those TVs. Shipping only the ES5 bundle means the desktop production preview runs exactly the TV code. It also avoids plugin-legacy's modern-detection script (`import 'data:…'`), which a strict CSP blocks, causing a double boot. Vite 8's oxc minifier and the bundler's CJS wrapper re-introduce ES2015 syntax, so we use `minify: 'terser'` plus `scripts/legacy-es5.mjs` (Babel downlevel, then an AST check that fails the build on any ES2015+ syntax). CSS is a static `public/style.css`, because legacy builds inject CSS through `<style>`, which CSP blocks.

## 1. Directory structure & module boundaries

```
dj-stream-background-generator/
├─ index.html                  # single <canvas>, no external assets
├─ vite.config.ts              # base "./", plugin-legacy (ES5-only bundle), terser
├─ netlify.toml                # build cmd, publish dir, security + cache headers
├─ scripts/                    # post-build guards: legacy-es5.mjs, verify-csp.mjs
├─ tsconfig.json               # strict
├─ .gitignore  .env.example  README.md  manifest.md  LICENSE
├─ docs/architecture.md        # this file
└─ src/
   ├─ main.ts                  # bootstrap only: config → engine → controls; auto-starts
   ├─ vite-env.d.ts            # typed VITE_* env contract
   ├─ config/config.ts         # defaults ← import.meta.env ← URL params, validated
   ├─ engine/                  # knows WebGL, knows nothing about specific presets
   │  ├─ GLContext.ts          # WebGL1 context, capability probe, loss/restore lifecycle
   │  ├─ ResourceRegistry.ts   # owns every GL object; recipes for rebuild; dispose
   │  ├─ ShaderCompiler.ts     # prelude injection, compile + link, error reporting
   │  ├─ RenderTarget.ts       # FBO + RGBA8 texture, NPOT-safe params, resize
   │  ├─ Renderer.ts           # preset → FBO pass(es), composite → screen
   │  ├─ Clock.ts              # float64 master clock, preset-local time, phases
   │  └─ QualityGovernor.ts    # frame-time EMA → render scale / freeze-outgoing
   ├─ director/                # knows presets & timing, knows nothing about GL
   │  ├─ Director.ts           # HOLD → PREWARM → CROSSFADE → HOLD state machine
   │  ├─ Playlist.ts           # seeded shuffle, no immediate repeats, tier filter
   │  └─ palettes.ts           # cosine palette generator
   ├─ presets/
   │  ├─ index.ts              # registry array of ShaderPreset
   │  ├─ _prelude.glsl         # precision block, shared uniforms, helpers
   │  └─ <presetId>/{preset.ts, frag.glsl}
   ├─ ui/
   │  ├─ Controls.ts           # keyboard + Magic Remote (keyCode-based) + click
   │  ├─ Overlay.ts            # HUD: FPS, preset, registry counts, 9:16 crop guide
   │  └─ Kiosk.ts              # feature-detected fullscreen, wake lock, cursor hide
   └─ util/rng.ts              # mulberry32 seeded PRNG
```

Boundary rule: `director/` emits intents and never touches GL; `engine/` executes and never decides timing; `presets/` are pure data + GLSL. GLSL is imported with Vite's `?raw` suffix.

## 2. `ShaderPreset` interface & uniform contract

```ts
export type QualityTier = 'light' | 'medium' | 'heavy';

export interface ParamSpec { min: number; max: number; default: number; }

export interface ShaderPreset {
  readonly id: string;                 // kebab-case, used in ?preset=
  readonly name: string;               // HUD label
  readonly fragment: string;           // GLSL ES 1.00 body; no precision block, no prelude
  readonly tier: QualityTier;          // only light/medium ship by default
  readonly params: Readonly<Record<string, ParamSpec>>; // → uniform float u_p_<key>
  readonly timeScale?: number;         // default 1.0
  readonly minHoldSeconds?: number;
}
```

### Prelude (injected by the engine, every preset)

```glsl
#ifdef GL_FRAGMENT_PRECISION_HIGH
  precision highp float;
  #define DJ_HIGHP 1
#else
  precision mediump float;
#endif
```

The engine never refuses to start for lack of `highp`; it records the result for the HUD and adjusts the Director (see §4).

### Uniforms

| Uniform | Type | Meaning |
|---|---|---|
| `u_time` | `float` | Preset-local seconds, **starts at 0.0** on every activation |
| `u_phase` | `vec4` | `fract(t / {8, 16, 32, 64}s)`, computed in float64 on CPU |
| `u_seed` | `float` | Per-activation random in [0,1) — the primary source of variety |
| `u_resolution` | `vec2` | FBO pixel size (not canvas size) |
| `u_palette[4]` | `vec3` | Cosine palette a, b, c, d (regenerated per activation) |
| `u_intensity` | `float` | Global energy multiplier |
| `u_p_*` | `float` | Randomized preset params |

Uniforms are declared only in the fragment shader (GLSL ES 1.00 requires matching precision for uniforms shared across stages; we avoid sharing).

### Preset authoring rules (enforced in review)

1. **All periodic/oscillating motion uses `u_phase`** (e.g. `sin(TAU * u_phase.x)`), never `sin(u_time * k)`. Phases stay in [0,1), where even mediump has ~0.0005 absolute precision.
2. `u_time` is only for slow monotonic drift (`u_time * 0.05`-style), so mediump quantization is invisible.
3. Variety comes from `u_seed`, `u_p_*`, and `u_palette` — not from time offsets. The palette frequency `c` is integer-valued, so `palette(t)` is 1-periodic: adding any `u_phase` component to `t` never shows a seam when the phase wraps.
4. Compose around `centeredUV()` origin (0,0) with radial/central symmetry so the 9:16 TikTok crop of the 16:9 TV always contains the focal point.
5. GLSL ES 1.00 only: `gl_FragColor`, `texture2D`, `varying`; loops must have constant bounds; no dynamic array indexing except by loop index.

## 3. Crossfade pipeline (WebGL1)

```
HOLD:       preset A → FBO_A                       → composite(A)      → screen
CROSSFADE:  preset A → FBO_A, preset B → FBO_B     → composite(A,B,α)  → screen
after:      swap roles; FBOs reused, never reallocated
```

- Two persistent FBOs, `RGBA / UNSIGNED_BYTE` (guaranteed renderable in WebGL1), `CLAMP_TO_EDGE` + `LINEAR`, no mipmaps (NPOT-safe). Reallocated only on resize (debounced 250 ms) or context restore. Framebuffer completeness checked on every (re)allocation.
- Fullscreen triangle in a plain `ARRAY_BUFFER`; no VAO dependency (`OES_vertex_array_object` is not assumed).
- Composite: `α = smootherstep(progress)`, upscales from render scale to canvas, light ordered dither to hide 8-bit banding.
- **Weak-GPU fallback — freeze outgoing:** a crossfade doubles fill cost. When the QualityGovernor is at its lowest render scale, the outgoing preset stops re-rendering during the fade (FBO_A is held as a still frame while B fades in), so transition cost ≈ HOLD cost.
- **No black frames:**
  1. `KHR_parallel_shader_compile` is not assumed. Instead, the first preset is compiled and shown immediately on load; remaining programs are compiled **one per idle frame** afterwards and cached for the whole session. Transitions therefore never compile. A preset whose program fails to compile/link is dropped from the playlist (logged once).
  2. A crossfade begins only if the target program is linked and valid.
  3. Nothing clears the screen to black as a "default"; first boot and post-restore fade in.
- Program cache holds all shipped presets (small count) — no compile/delete churn per cycle.

### Director (implemented in M3)

```
HOLD ──(≤ 5 s of hold left, or a skip)──▶ PREWARM ──(program ready AND hold over / skip)──▶ CROSSFADE ──▶ HOLD
```

- **Pure TypeScript:** the Director makes no GL calls. Its only view of the engine is a `ProgramProvider` (`status(preset)` / `request(preset)`). Each activation carries a `slot` (0/1 = target A/B); the slots swap roles after every fade, so nothing is copied.
- **Hold:** `cycleSeconds` (or the preset's `minHoldSeconds`, whichever is larger), counted from the end of the preset's fade-in.
- **PREWARM:**
  - If the candidate's program is still pending, the current preset keeps holding.
  - After 10 s pending, a different candidate is tried.
  - A failed program disables that preset for the session.
- **CROSSFADE:** automatic fades use `fadeSeconds` with quintic smootherstep easing. Manual skips use `min(2 s, fadeSeconds)`.
- **Skips during a fade** are queued until it finishes. Cutting a fade short would pop.
- **Previous** pops a 16-entry history. Pausing stops automatic transitions; skips still work.
- **Playlist:** a seeded shuffle bag that never repeats the same preset back to back.
  - Each activation draws a new integer seed from the master RNG, so `?seed=N` reproduces the whole sequence.
- **Program compilation:**
  - The first preset compiles synchronously at boot.
  - The others compile one per frame, never during a crossfade.
  - Context restore rebuilds everything at once while the screen is blank anyway.

## 4. Resources, context loss, time precision

### ResourceRegistry
- Every GL object is created via the registry, which stores a recipe beside the handle.
- `disposeAll()` deletes in order: framebuffers → textures → programs → shaders → buffers. Called on `pagehide`/`beforeunload` and on Vite HMR `dispose`.
- Zero allocations in the frame loop: cached uniform locations, preallocated `Float32Array`s, ring-buffer stats, no per-frame logging.
- Debug HUD shows `registry.counts()`; these must stay flat during soak tests.

### webglcontextlost / restored
1. `contextlost`: `preventDefault()`, invalidate handles (no `delete*` on a lost context). The rAF loop keeps running but skips every GL call, so the Clock and Director continue on the CPU. *(Implemented in M2. This replaces the original "cancel rAF", which would have stopped the clock.)*
2. `contextrestored`: rebuild from recipes, reapply Director state, fade in.
3. Watchdog: no restore within 3 s → replace the `<canvas>` and create a fresh context.
4. `Shift+L` / Blue (debug) triggers `WEBGL_lose_context` when the extension exists and restores after 1 s. `Shift+K` (debug) loses the context without restoring, to exercise the watchdog. Both are also available as `__dj.loseContext(ms | null)`.
5. Input listeners live on `window`, never on the canvas, because the watchdog can replace the canvas element.

### Time precision
- Master clock is float64 from `performance.now()` deltas; `dt` clamped to 100 ms (no jumps after stalls/sleep).
- `u_time` restarts at **0.0** each activation; with 30–60 s cycles it stays small.
- Self-crossfade: whenever the current preset's local time exceeds **1800 s on highp** or **120 s on mediump** (paused, or a very long cycle), it crossfades into the same preset with the same seed, palette and params but a fresh `u_time = 0`. The look is unchanged; the phases differ, so the result is a smooth blend between two states of the same scene, never a cut.
- `u_phase` is computed as `fract()` in float64 on the CPU — exact regardless of session length.

### Long-session safeguards
- QualityGovernor (implemented in M4, `engine/QualityGovernor.ts`):
  - **Levels:** L0 ×1.0 → L1 ×0.8 → L2 ×0.66 of `VITE_RENDER_SCALE` (0.5 → 0.4 → 0.33) → L3 = L2 + freeze-outgoing.
  - **Downgrade:** after the frame-time EMA stays above 22 ms (≈45 fps) for 3 s.
  - **Upgrade:** after it stays below 18 ms for 30 s.
  - **Anti-oscillation:**
    - Decisions are ignored for 3 s after a change.
    - An upgrade that falls back within 60 s counts as failed. After 2 failed upgrades, the governor stays at that level for the session.
  - **Excluded frames:** shader-compile frames, lost-context frames, and the first 1 s after boot or recovery.
  - **Applying a level:** scale changes reallocate the targets, so they're applied only between crossfades.
  - **Freeze-outgoing:** skips re-rendering the outgoing preset during a fade, but only if its target still holds a valid frame (it doesn't right after a resize or restore).
  - **Toggles:** `?governor=0` / `VITE_QUALITY_GOVERNOR=false` disables it. `__dj.setQualityLevel(n)` forces a level.
- `devicePixelRatio` capped at `VITE_DPR_CAP` (default 1).
- Wake lock: feature-detected `navigator.wakeLock`, re-requested on `visibilitychange`. Absent on old webOS — **risk to verify on device**: if the TV screensaver triggers during a set, disable it in TV settings (documented in README).

## 5. Compatibility rules (old Chromium)

- Every non-baseline API is feature-detected and wrapped; failure is silent and non-fatal:
  - Fullscreen: `requestFullscreen` → `webkitRequestFullscreen` → no-op.
  - Wake lock: `'wakeLock' in navigator` → else no-op.
  - `WEBGL_lose_context`, `OES_standard_derivatives`: optional.
- Keyboard input uses `keyCode` (Chromium < 51 lacks `KeyboardEvent.key`).
- No `ResizeObserver` dependency (Chromium 64+); use `resize` event with debounce.
- Shipped JS: ES5 only, verified at build time (`npm run build` / `npm run verify`). TypeScript `lib` is pinned to `ES2017` + `DOM`, so newer built-ins are a type error even though core-js would polyfill many of them.

## 5b. Kiosk (implemented in M4, `ui/Kiosk.ts`)

- **Fullscreen** on `documentElement`, so the HUD stays visible.
  - Uses `requestFullscreen`, falling back to `webkitRequestFullscreen`, and otherwise logs a hint.
  - Toggles are debounced by 400 ms, because the Magic Remote's OK can fire both a click and a keydown.
- **Wake lock:** `navigator.wakeLock.request('screen')` where supported, re-acquired on `visibilitychange`.
- **Pointer:** auto-hides after 3 s idle via a `body.hide-cursor` class (CSS only, CSP-safe).
- Input listeners live on `window`/`document` (the canvas can be replaced).

## 6. Controls

Auto-starts on page load with zero interaction.

| Action | Keyboard | Magic Remote |
|---|---|---|
| Toggle fullscreen | `F` | OK (keyCode 13) or pointer click anywhere |
| Skip to next preset | `Space` / `→` | Right |
| New palette (same preset, 2 s fade) | `C` | Yellow (405) |
| Previous preset | `←` | Left |
| Pause/resume cycling | `P` | Red (403) |
| Toggle HUD / crop guide | `H` | Green (404) |
| Context-loss test (debug only) | `Shift+L` | Blue (406), debug only |

Fullscreen requires a user gesture, so it can only be toggled by a click/keypress, never automatically. On webOS the browser's own full-screen view mode is the fallback.

## 7. Config

Precedence: defaults ← `VITE_*` (build time) ← URL params (runtime, e.g. `?cycle=30&preset=neon-tunnel&debug=1`). All `VITE_*` values are embedded in the public bundle — never put secrets there; the app requires none.

### Input validation (hardened 2026-11-30)

URL params are untrusted input. `config/config.ts` treats them as such:

| Concern | Rule |
|---|---|
| Prototype pollution | The query is parsed into an `Object.create(null)` map, so `__proto__` and `constructor` are inert keys. The app only ever reads fixed keys. |
| Oversized query (DoS) | Only the first 32 `&`-pairs are parsed. Values echoed into warnings are truncated to 64 characters. A malformed `%` escape skips just that pair. |
| Numbers | Must match a plain-decimal pattern, so hex, `Infinity` and empty values are rejected. Each must also be finite and inside its range: `cycle` 5–3600, `fade` 0.5–60, `scale` 0.1–1, `dpr` 0.5–3. `fade ≥ cycle` is replaced by `cycle / 2`. |
| `seed` | Must be 1–10 digits and at most 2³²−1. |
| `preset` | Lower-cased, then must match `/^[a-z0-9-]{1,64}$/`. An unknown id falls back to a random preset. |
| Booleans / tier | Checked against a fixed allow-list. |
| Output sinks | Config values reach only `console.*` and `textContent`. There are no `innerHTML` or `eval` sinks anywhere in `src/`. |

Every rejection is a `[dj] config:` console warning, never a crash. The debug API (`?debug=1` only) also validates its inputs: `setQualityLevel` is clamped to 0–3, and `setSelfCrossfadeAfter` requires a finite value of at least 1 s.

## 8. Deployment (Netlify)

`netlify.toml`: `npm run build`, publish `dist`, pinned Node version, SPA fallback redirect, immutable caching for `/assets/*`, `no-cache` for `index.html`, and security headers (CSP `default-src 'none'`, `script-src 'self'` + the sha256 of plugin-legacy's single inline loader, with `'unsafe-inline'` as a CSP1 fallback that hash-aware browsers ignore; `scripts/verify-csp.mjs` fails the build if the hash drifts; `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` denying camera/microphone/geolocation).

## 9. Milestones

| # | Milestone | Done when |
|---|---|---|
| M1 | Scaffold: git init, Vite + TS, legacy build, hygiene files, README, netlify.toml | `npm run build` passes; ES5 + CSP guards pass ✅ |
| M2 | Engine: WebGL1 context, registry, clock, one test preset, loss/restore | `Shift+L` recovers with no visible glitch ✅ |
| M3 | Director + crossfade + idle-frame compile | 2 presets cycle, no black frames ✅ |
| M4 | 4–5 light/medium presets, palettes, controls, kiosk | Full set runs on the LG TV ✅ (59 fps mid-crossfade, L0) |
| M5 | Soak test (60 min, then 4 h) on the TV | Flat registry counts, flat heap, stable frame time |

## 10. Extending the project (continuity guide)

Read this section first in any new session. Before you change anything, run `npm run build` and check that the four guards pass: `tsc`, the Vite build, `legacy-es5`, and `verify-csp`.

### 10.1 Adding a shader preset

1. **Scaffold:** create `src/presets/<camelId>/frag.glsl` and `preset.ts`. Copy `radialBloom/` as the template.
   - `id` is kebab-case, and must match `/^[a-z0-9-]{1,64}$/` because `?preset=` validates against it.
   - `params` keys become `uniform float u_p_<key>`. Each activation picks a random value in `[min, max]`.
2. **Write GLSL ES 1.00 only:**
   - Use `gl_FragColor` and `texture2D`, and keep loop bounds constant.
   - Use `centeredUV()`, `palette()`, `osc01()`, `TAU`, `u_phase`, `u_seed` and `u_intensity` from `_prelude.glsl`. Don't declare a precision block or prelude uniforms yourself.
   - Follow the §2 authoring rules. Periodic motion uses `u_phase` only. `u_time` is for slow drift only. Keep the focal point centered or symmetric so it survives the 9:16 crop.
3. **Register** it in the `PRESETS` array in `src/presets/index.ts`.
4. **Budget:** `light` means a few trig ops per pixel. `medium` means fixed-count loops and ≤ ~30 hash evaluations per pixel. Use no textures. `heavy` presets are excluded by default (`VITE_MAX_TIER=medium`).
5. **Verify:**
   - Run `npm run dev` and open `?preset=<id>&cycle=8&fade=3`. The HUD should show `<id> ok`.
   - Run `npm run build` and confirm all guards are green.
   - On the TV, check the HUD `fps` and `quality` lines. The governor should stay at L0.
6. **Expect the GL object baseline to change:** the program count rises by one, giving `buf 1, prog 7, tex 2, fbo 2`. Update the README and `manifest.md`.

### 10.2 M5 soak test protocol (60 min, then 4 h)

**Setup:**
- Open `https://<site>.netlify.app/?debug=1` on the TV. Use default cycle and fade unless you're stress-testing.
- Turn off the TV screensaver and auto power-off, because the wake lock is unsupported on webOS.
- Enter fullscreen with OK.

**Record at T+0, 15 min, 30 min, 60 min (then hourly to 4 h):**

| Field | Source | Pass criterion |
|---|---|---|
| `gl objs` | HUD | Exactly `buf 1 prog 6 tex 2 fbo 2` (+1 prog per added preset) at every reading |
| `fps` / frame EMA | HUD / `[dj] perf:` console line every 30 s | No downward trend. EMA within ±2 ms of the T+0 value. |
| `quality` | HUD | Holds L0, or settles once and doesn't oscillate (`changes` stays small) |
| `cycles` | HUD | Grows steadily (≈ 1 transition per `cycle + fade` s). Self-fades appear after 1800 s of preset-local time only when paused. |
| `context` | HUD | `losses 0` expected. If a loss occurs, recovery must complete and counts must return to baseline. |
| `uptime` | HUD | Matches wall-clock time, with no stalls |
| Visual | Eyes / phone camera | No stutter, banding or "stepping" motion at 4 h. Crossfades show no black flash. |

**Optional heap check:** run the same URL in desktop Chrome for 4 h and take heap snapshots in DevTools at 0, 1 and 4 h. The JS heap should be flat, because the frame loop allocates nothing.

**Record results** in `manifest.md`: add a row to the Session Log and mark M5 done in the Milestones table.

### 10.3 Optional Service Worker for true offline-first

The app keeps running offline once it's loaded. A reload while offline, however, fails without a Service Worker. Adding one is optional and should stay low-risk.

**Compatibility:**
- Feature-detect with `'serviceWorker' in navigator`. Chromium 38–39 webOS builds lack it, so it must be a pure progressive enhancement.
- Register **from the bundle** (`main.ts`), never with an inline script. A new inline script would change the CSP hash and fail `verify-csp`.
- Only register on HTTPS (Netlify) or localhost.

**Precache list:**
- Generate it at build time, for example with a `scripts/sw-manifest.mjs` step after `legacy-es5.mjs`. It should list `index.html`, `style.css`, `favicon.svg` and every `dist/assets/*-legacy-*.js`.
- Asset names are content-hashed, so use cache-first for `/assets/*` and network-first, falling back to cache, for `index.html`.

**CSP and headers:**
- `worker-src` falls back to `script-src 'self'`, so `/sw.js` is allowed as-is. If you add an explicit directive, make it `worker-src 'self'`.
- Add a `[[headers]] for = "/sw.js"` block with `Cache-Control = "no-cache"`, so updates propagate.
- Keep the SPA redirect from serving `index.html` for `/sw.js`. It won't, because Netlify serves existing files before applying redirects.

**Code rules:**
- `sw.js` must be ES5 (old Chromium). Either write it by hand in ES5 or run it through `legacy-es5.mjs`.
- Add it to the ES5 check.

**Updates:**
- Bump a `CACHE_VERSION` derived from the build hash.
- Delete old caches in `activate`.
- Do not call `skipWaiting()` mid-set. A new version should take over on the next manual reload, never while streaming.

**Verify:**
- In DevTools, go to Application → Service Workers, set the network Offline, and reload. The app should boot.
- On the TV, load once, disconnect Wi-Fi, then reload.

### 10.4 Other extension points

- **New palette family:** add an entry to `PALETTE_FAMILIES` in `director/palettes.ts`. Keep `c` integer-valued so the palette stays 1-periodic.
- **New control:** add a `keyCode` to `KEY` and a handler in `ui/Controls.ts`. Use `keyCode`, not `key`, because old Chromium lacks it. Document it in the README and §6.
- **New URL param:** add it in `config/config.ts`, using `num`, `bool` or an allow-list. Never pass a raw query value into the DOM or GLSL source. Document it in the README and §7.
- **Header or CSP change:** edit `netlify.toml`. `npm run preview` serves the same headers, so test there. If plugin-legacy's inline loader changes, update the pinned hash, which `verify-csp` reports.
