# DJ Stream Background Generator

A psychedelic visual backdrop for the TV behind a DJ booth on TikTok Live. The TV draws every frame itself, live, from math. Nothing is streamed and no media files are used, so nothing on screen can be copyright-flagged.

> **Status:** M4 complete. Five presets cycle with seamless crossfades, adaptive quality is on, and remote control, fullscreen and kiosk mode all work. Verified on an LG webOS TV (Mali-G52) at 59 fps mid-crossfade. **Next:** deploy to Netlify, then run the M5 soak test (60 min, then 4 h). See [`manifest.md`](manifest.md) for live project state and [`docs/architecture.md`](docs/architecture.md) for the design.

## Why it works this way

### 1. The TV's own GPU renders every pixel

Most "visualizer" backdrops are videos: a server streams megabytes per second to the TV, and the TV just decodes them. This app works the other way around.

- **The host only delivers a tiny static bundle, once:** about 55 kB gzipped (~150 kB raw) of JavaScript plus a stylesheet. After that the server has nothing more to send.
- **The TV's graphics chip does all the work.** On the target LG TV that's a Mali-G52. Each preset is a small GLSL program (WebGL1 / GLSL ES 1.00) that computes the colour of every pixel from coordinates, time and a random seed, 60 times a second.
- **The visuals never end or repeat.** Each preset activation gets a fresh seed, colour palette and parameters. There is no video file to loop and no frame cache to fill up.

### 2. Works offline, with zero copyright risk

- **No network needed after load.** Once the page has loaded, it uses zero bandwidth and makes no API calls. It loads no fonts or CDN files, and needs no internet connection to keep running. Unplug the router mid-set and the visuals carry on.
  - **Fully offline setup:** serve the build from a PC on the same Wi-Fi with `npm run build && npm run preview`, and open the `Network:` URL on the TV. No internet access is needed at all.
  - **Why not open the file directly?** Opening `dist/index.html` straight from disk (`file://`) is not supported, because browsers block its scripts there.
  - **After a reload:** a reload re-fetches the ~150 kB bundle. True offline-first caching (a Service Worker) is a planned option, see `docs/architecture.md` §10.
- **Enforced, not just promised.** The Content Security Policy (`default-src 'none'`, `connect-src 'self'`) blocks every third-party request.
- **Nothing copyrighted on screen.** The repository contains no images, video, music, fonts or third-party art. Everything you see is computed by our own shader code at runtime. That removes the TikTok Live takedown risk that comes with playing licensed or found visuals behind a set.

### How it works, in plain English

1. **Load.** The TV's browser downloads one ES5 JavaScript bundle. It's built for very old webOS Chromium (version 38 and up).
2. **Compile.** The first shader preset compiles right away, so there's something on screen immediately. The rest compile one per frame in the background.
3. **Render.** Each frame, the current preset draws into an offscreen image at half resolution, which saves GPU work. A final pass scales it up to full screen and adds a light dither to hide colour banding.
4. **Cycle.** Every 45 s (configurable), a "director" picks the next preset and crossfades to it over 6 s. A crossfade only starts once the next shader is ready, so there's never a black frame.
5. **Self-protect.** A quality governor watches frame times and lowers the resolution if the TV can't keep up. If the GPU driver resets, the app rebuilds all its graphics resources and fades back in. The math is built so it doesn't lose precision over very long sessions.

## Goals

- **Runs for 4+ hours unattended:** no memory leaks, recovery from GPU context loss, no time-precision drift.
- **Smooth transitions:** presets crossfade on a timer with zero black-screen flashes.
- **Works on weak hardware:** targets an older LG Smart TV's built-in webOS browser (old Chromium, weak GPU, no keyboard) using WebGL1 / GLSL ES 1.00.
- **Framed for vertical video:** the TV is 16:9, but viewers see a 9:16 phone-camera crop, so compositions stay centered and symmetric.
- **Zero interaction:** auto-starts on page load.

## Quick start

Requires Node.js 20.19+ or 22.12+ (see `.nvmrc`).

```bash
git clone https://github.com/sbogucki12/dj-stream-background-generator.git
cd dj-stream-background-generator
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

All parameters are validated:
- Out-of-range or non-decimal numbers fall back to the default. Ranges: `cycle` 5–3600, `fade` 0.5–60 (and always shorter than `cycle`), `scale` 0.1–1, `dpr` 0.5–3.
- `seed` must be an integer from 0 to 4294967295.
- `preset` must be a kebab-case id.
- Each rejected value logs one `[dj] config:` warning to the console. Bad parameters never stop the app from starting.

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

1. In Netlify, choose **Add new site → Import an existing project → GitHub**, then pick `sbogucki12/dj-stream-background-generator`.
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

## Adding a preset

Create `src/presets/<id>/frag.glsl` and `src/presets/<id>/preset.ts`, then add the preset to the `PRESETS` array in `src/presets/index.ts`. Follow the authoring rules in [`docs/architecture.md`](docs/architecture.md) §2 and the step-by-step checklist in §10.

## Security

- **Strict CSP:** `default-src 'none'`. The only allowed scripts are our own bundle plus one hash-pinned inline loader. A build guard (`scripts/verify-csp.mjs`) checks that hash.
- **Other headers:** `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, and a Permissions-Policy that denies camera, microphone and geolocation.
- **No HTML injection:** the app never writes HTML from strings. All text goes through `textContent`.
- **Validated input:** URL parameters are parsed into a prototype-less object, capped at 32 pairs and validated against strict patterns.
- **No secrets:** there are no runtime dependencies, no network calls and no secrets.
- **Dependency audit:** `npm audit` reports 0 vulnerabilities (2026-11-30). All dependencies are build-time only.

## Copyright policy

All visuals are generated mathematically at runtime. The repository contains no third-party images, video, music, or fonts, so nothing shown on stream carries copyright exposure.

## License

[MIT](LICENSE)
