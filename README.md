# dj_stream_background

A 100% procedural, zero-copyright psychedelic visual backdrop for the TV behind a DJ setup on TikTok Live. Every pixel is generated at runtime by GLSL shaders. There are no images, videos, external APIs, or third-party assets.

> **Status:** M4 — Five presets cycle with seamless crossfades, and adaptive quality is active. Full keyboard and Magic Remote controls work, along with fullscreen, wake lock and cursor hiding. Verified on an LG webOS TV (Mali-G52): 59 fps during crossfades at quality level L0. Next: M5 soak test on the TV. See [`manifest.md`](manifest.md) for live project state and [`docs/architecture.md`](docs/architecture.md) for the approved design.

## Goals

- **Runs for 4+ hours unattended:** no memory leaks, recovery from GPU context loss, no time-precision drift.
- **Smooth transitions:** presets crossfade on a timer with zero black-screen flashes.
- **Works on weak hardware:** targets an older LG Smart TV's built-in webOS browser (old Chromium, weak GPU, no keyboard) using WebGL1 / GLSL ES 1.00.
- **Framed for vertical video:** the TV is 16:9, but viewers see a 9:16 phone-camera crop, so compositions stay centered and symmetric.
- **Zero interaction:** auto-starts on page load.

## Quick start

Requires Node.js 20.19+ or 22.12+ (see `.nvmrc`).

```bash
npm install
npm run dev       # local dev server (native ESM, hot reload)
npm run build     # type-check, build, downlevel legacy bundle to ES5, verify CSP
npm run preview   # serve the production build locally
npm run verify    # re-run the ES5 + CSP checks against dist/
```

## Testing locally

| Mode | Command | URL | What runs |
|---|---|---|---|
| Dev | `npm run dev` | http://localhost:5173/ | Native ESM + hot reload. HUD and debug keys are **on** by default. No CSP. |
| Production | `npm run build && npm run preview` | http://localhost:4173/?debug=1 | The exact ES5 bundle the TV gets, served with the **same CSP and security headers as Netlify**. Add `?debug=1` for the HUD and debug keys. |

Both servers also listen on your LAN. Vite prints a `Network:` URL, so you can open it on the TV's browser at home before deploying.

Useful URL parameters:
- `?debug=1`
- `?cycle=6&fade=3` (fast cycling for testing)
- `?seed=1234` (reproduces the whole sequence of presets, palettes and params)
- `?scale=0.75`
- `?preset=kaleido-mandala` (the first preset to show)
- `?governor=0` (disables adaptive quality)

### What to verify (M4)

**On the TV:** open `http://<your-pc-ip>:4173/?debug=1&cycle=8&fade=3` from your `npm run preview` session, or the Netlify URL.
**On desktop:** open http://localhost:4173/?debug=1&cycle=8&fade=3, or http://localhost:5173/?cycle=8&fade=3 for dev.

1. **All five presets cycle.** Watch for Radial Bloom, Liquid Mirror, Kaleido Mandala, Neon Tunnel and Nebula Flow, in a shuffled order with no back-to-back repeats.
   - The HUD `programs` line shows all five as `ok` within a few seconds of load.
   - Every crossfade is smooth, with no dark flash.
   - Each preset is centered inside the dashed 9:16 guide.
2. **HUD** (now bottom-left, clear of the TV address bar):
   - `fps` is on the first line.
   - `gl objs buf 1 prog 6 tex 2 fbo 2`. **These numbers must never change.**
   - `quality L0/3 … (governor on)` stays at **L0** if the TV keeps up. If it drops, it reads `L1`/`L2` with a lower `target` size, or `L3 freeze-outgoing`.
3. **Perf log:** in debug mode the console prints a line every 30 s:
   `[dj] perf: <fps> fps | frame EMA <ms> ms | quality L<n> x<scale> | target … | <preset>`.
   Level changes are logged as `[dj] quality L0 -> L1 …`.
4. **New palette** (`C` or the Yellow button). The current preset crossfades (2 s) into the same preset with a new colour palette and params. The HUD `palette` shows the family name (rainbow, neon, electric, vapor, acid, ocean, sunset, toxic).
5. **Fullscreen.** Press `F`, the remote's OK button, or click / point-and-click anywhere. The page goes fullscreen and the HUD `kiosk` line shows `fullscreen on`. Toggle again to exit.
   - On the TV, if the HUD shows `fullscreen n/a` or nothing happens, the browser lacks the Fullscreen API. Use the webOS browser's own full-screen view instead.
6. **Cursor:** the mouse/Magic Remote pointer hides after 3 s without movement.
7. **Wake lock:** the HUD `kiosk` line shows `wake lock active` where supported, or `unsupported` (expected on older webOS; disable the TV screensaver instead).
8. **Governor test** (optional, from the console): `__dj.setQualityLevel(3)` forces the lowest level. The render size drops to 0.33×, and during crossfades the outgoing preset freezes. There must still be no dark flash. `__dj.setQualityLevel(0)` restores it, but this also turns automatic adaptation off until reload.
9. **Earlier checks still apply:**
   - next/previous, pause, self-crossfade (`__dj.setSelfCrossfadeAfter(5)` while paused)
   - `Shift+L` / `Shift+K` context-loss recovery
   - resize

Without `?debug=1` in production, the HUD is hidden, the debug keys do nothing, and `window.__dj` doesn't exist.

## Configuration

Copy `.env.example` to `.env` to change build-time defaults. URL parameters override them at runtime (for example `?cycle=30&debug=1`), so you can tune things on the TV without a rebuild.

| Variable | Default | Meaning |
|---|---|---|
| `VITE_CYCLE_SECONDS` | `45` | Seconds each preset holds |
| `VITE_FADE_SECONDS` | `6` | Crossfade duration |
| `VITE_RENDER_SCALE` | `0.5` | Offscreen render scale (fraction of screen) |
| `VITE_DPR_CAP` | `1` | `devicePixelRatio` cap |
| `VITE_MAX_TIER` | `medium` | Highest preset tier: `light` \| `medium` \| `heavy` |
| `VITE_QUALITY_GOVERNOR` | `true` | Adaptive quality: lowers render scale, then freezes the outgoing preset during fades, if the device drops below ~45 fps (URL: `?governor=0`) |
| `VITE_DEBUG_HUD` | `false` | FPS, preset name, GL resource counts, 9:16 crop guide |

> Every `VITE_*` value is embedded in the public bundle. Never put secrets in `.env`. The app needs none.

## Controls

| Action | Keyboard | LG Magic Remote |
|---|---|---|
| Toggle fullscreen | `F` / click | OK, or point and click |
| Next preset | `Space` / `→` | Right |
| Previous preset | `←` | Left |
| New palette for the current preset | `C` | Yellow |
| Pause / resume cycling | `P` | Red |
| Toggle HUD / crop guide | `H` | Green |
| Context-loss test (debug only) | `Shift+L` | Blue |
| Context loss without restore, which tests the watchdog (debug only) | `Shift+K` | — |

The pointer auto-hides after 3 s. A screen wake lock is requested where the browser supports it.

## Deployment (Netlify)

Everything is configured in [`netlify.toml`](netlify.toml): build command, publish directory, Node version, SPA fallback, caching, and a strict Content Security Policy. No environment variables are required.

1. In Netlify, choose **Add new site → Import an existing project → GitHub**, then pick this repository.
2. Leave the detected settings as they are. They come from `netlify.toml`: build command `npm run build`, publish directory `dist`, Node 22.
3. Deploy. The build fails loudly if the ES5 or CSP guards fail, so a green deploy means the TV bundle is valid.
4. On the TV, open the site URL and bookmark it. Click once (or press OK) for fullscreen.
5. To inspect on the TV, append `?debug=1` to show the HUD and enable the debug keys. Without it, the HUD is hidden and can be toggled with `H`/Green.

To change defaults without editing code, set `VITE_*` variables in **Site configuration → Environment variables** and redeploy, or use URL parameters per device.

### TV compatibility notes

- **Legacy-only bundle:** older webOS browsers (Chromium 38–53) predate ES modules. The production build therefore ships a single ES5 bundle (SystemJS + core-js polyfills) to every browser. `scripts/legacy-es5.mjs` downlevels it and fails the build if any ES2015+ syntax survives. `scripts/verify-csp.mjs` fails the build if the CSP would block the loader.
- **Screensaver:** old webOS browsers lack the Screen Wake Lock API. If the TV dims or shows its screensaver during a set, turn off the screensaver and auto power-off in the TV settings.
- **Fullscreen:** browsers only allow fullscreen after a user gesture. Click once with the Magic Remote pointer.

## How we build this: Gemini + Claude Code

This project is built in collaboration with two AI assistants, coordinated through living documents:

- **Gemini** handles ideation and project direction. It shapes requirements, constraints, and the briefs handed to Claude Code.
- **Claude Code** handles engineering. It proposes architecture, implements milestones, and verifies builds in the repository.
- **Architecture review gate:** before any significant code is written, Claude Code proposes the design ([`docs/architecture.md`](docs/architecture.md)), and it needs explicit human approval. There's no blind iteration.
- **Continuity:** [`manifest.md`](manifest.md) is the shared source of truth for state, blockers, and next steps. It's updated at the end of every milestone, so any assistant or human can pick up where the last session left off.

## Project structure

```
docs/architecture.md        approved design (pipeline, uniforms, lifecycle)
scripts/                    post-build guards (ES5 legacy bundle, CSP hashes)
public/                     static stylesheet + favicon (kept out of JS for CSP)
src/main.ts                 bootstrap, frame loop, HUD text, debug API
src/config/config.ts        defaults ← VITE_* ← URL params
src/engine/                 WebGL1: GLContext, ResourceRegistry, ShaderCompiler,
                            RenderTarget, Renderer, Clock, QualityGovernor, glsl/
src/director/               Director state machine, Playlist, activations, palettes
src/presets/                ShaderPreset types, GLSL prelude, 5 presets
src/ui/                     Overlay (HUD + 9:16 guide), Controls, Kiosk
src/util/rng.ts             seeded PRNG
```

## Presets

| Preset | Tier | Look |
|---|---|---|
| Radial Bloom | light | Centered petals and travelling rings |
| Liquid Mirror | light | Mirrored sine domain-warp plasma with liquid ridges |
| Kaleido Mandala | medium | Polar kaleidoscope with iterated folds and outward-travelling rings |
| Neon Tunnel | light | Checkered tunnel walls rushing toward the viewer, with neon edges |
| Nebula Flow | medium | Mirrored domain-warped value-noise clouds with bright filaments |

Each activation gets a random palette from 8 cosine-palette families and randomized params.

The presets are tuned for a Mali-G52 at render scale 0.5:
- Fixed-count loops, no textures, and at most ~30 hash evaluations per pixel.
- All motion is periodic in `u_phase`, so it loops seamlessly for any session length.

## Copyright policy

All visuals are generated mathematically at runtime. The repository contains no third-party images, video, music, or fonts, so nothing shown on stream carries copyright exposure.

## License

[MIT](LICENSE)
