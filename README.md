# dj_stream_background

A 100% procedural, zero-copyright psychedelic visual backdrop for the TV behind a DJ setup on TikTok Live. Every pixel is generated at runtime by GLSL shaders. There are no images, videos, external APIs, or third-party assets.

> **Status:** M3 — Two presets cycle automatically with seamless crossfades. Next/previous/pause controls work. More presets, fullscreen and kiosk mode land in M4. See [`manifest.md`](manifest.md) for live project state and [`docs/architecture.md`](docs/architecture.md) for the approved design.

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
- `?preset=liquid-mirror` (the first preset to show)

### What to verify (M3)

Open http://localhost:4173/?debug=1&cycle=6&fade=3 after `npm run build && npm run preview`. In dev, open http://localhost:5173/?cycle=6&fade=3. The short cycle makes transitions come every ~9 s instead of every ~51 s.

1. **Automatic cycling.** Watch the `director` line in the HUD (top-left; `H` or the remote's Green button toggles it). It goes:
   - `HOLD … next in Ns`
   - then `PREWARM … -> <next>` about 5 s before the switch
   - then `CROSSFADE 0→100% <current> -> <next>`
   - then `HOLD` again

   Radial Bloom and Liquid Mirror alternate. The blend should ease in and out smoothly, with **no black or dark flash at any point** and no jump at the start or end of a fade.
2. **HUD counters:**
   - `programs radial-bloom ok  liquid-mirror ok`. The second program compiles in the background during the first hold.
   - `cycles` counts up by one per transition.
   - `gl objs buf 1 prog 3 tex 2 fbo 2`. **These numbers must never change.**
3. **Next** (`Space` or `→`). The scene switches with a short 2 s crossfade. Pressing it again mid-fade doesn't cut the fade short; the extra skip runs right after the fade finishes.
4. **Previous** (`←`). Crossfades back to the preset that played before.
5. **Pause** (`P` or the Red button). The HUD shows `PAUSED` and no automatic transitions happen. Press again to resume with a full hold.
6. **Self-crossfade.** While paused, run `__dj.setSelfCrossfadeAfter(5)` in the console. Every ~5 s the same preset crossfades into a fresh copy of itself (`self-fades` counts up). That's the long-session `u_time` reset; normally it happens after 30 min. Restore it with `__dj.setSelfCrossfadeAfter(1800)`.
7. **Context loss mid-fade.** Press `→`, then quickly `Shift+L`. The screen recovers in about 1 s and the fade is still progressing (or has finished). It doesn't restart.
8. **Console on load:**
   - `[dj] webgl ready | fragment highp | …`
   - `[dj] seed=… | presets radial-bloom, liquid-mirror | cycle 6s fade 3s | first "…"`
   - No errors, and no CSP messages in preview.
9. **The M2 checks still apply:**
   - `Shift+K`: the watchdog replaces the canvas after about 3 s.
   - Resizing keeps the image centered.
   - The 9:16 guide frames the focal point.
10. **Console API** (debug mode only):
    - `__dj.director()`: state, current/next preset, mix, hold remaining, counters.
    - `__dj.next()`, `__dj.prev()`, `__dj.pause()`.
    - `__dj.counts()`, `__dj.stats()`, `__dj.caps()`, `__dj.loseContext(ms | null)`.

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
| `VITE_DEBUG_HUD` | `false` | FPS, preset name, GL resource counts, 9:16 crop guide |

> Every `VITE_*` value is embedded in the public bundle. Never put secrets in `.env`. The app needs none.

## Controls

| Action | Keyboard | LG Magic Remote |
|---|---|---|
| Toggle fullscreen | `F` | Click the screen |
| Next preset | `Space` / `→` | Right |
| Previous preset | `←` | Left |
| Pause / resume cycling | `P` | Red |
| Toggle HUD / crop guide | `H` | Green |
| Context-loss test (debug only) | `Shift+L` | Blue |
| Context loss without restore, which tests the watchdog (debug only) | `Shift+K` | — |

Everything except fullscreen is wired up as of M3. Fullscreen (`F` / click) and the remote's OK button land in M4.

## Deployment (Netlify)

Connect the repo to Netlify. Everything is configured in [`netlify.toml`](netlify.toml): build command, publish directory, Node version, SPA fallback, caching, and a strict Content Security Policy. Then open the site URL in the TV's web browser.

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
                            RenderTarget, Renderer, Clock, glsl/
src/director/               Director state machine, Playlist, activations, palettes
src/presets/                ShaderPreset types, GLSL prelude, presets
src/ui/                     Overlay (HUD + 9:16 guide), Controls
src/util/rng.ts             seeded PRNG
```

## Copyright policy

All visuals are generated mathematically at runtime. The repository contains no third-party images, video, music, or fonts, so nothing shown on stream carries copyright exposure.

## License

[MIT](LICENSE)
