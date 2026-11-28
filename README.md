# dj_stream_background

A 100% procedural, zero-copyright psychedelic visual backdrop for the TV behind a DJ setup on TikTok Live. Every pixel is generated at runtime by GLSL shaders. There are no images, videos, external APIs, or third-party assets.

> **Status:** M1 — Scaffold complete. The rendering engine lands in M2. See [`manifest.md`](manifest.md) for live project state and [`docs/architecture.md`](docs/architecture.md) for the approved design.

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
| Next preset | `Space` / `→` | OK / Right |
| Previous preset | `←` | Left |
| Pause / resume cycling | `P` | Red |
| Toggle HUD / crop guide | `H` | Green |
| Context-loss test (debug only) | `Shift+L` | Blue |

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
docs/architecture.md   approved design (pipeline, uniforms, lifecycle)
scripts/               post-build guards (ES5 legacy bundle, CSP hashes)
public/style.css       static stylesheet (kept out of JS for CSP)
src/main.ts            bootstrap
src/vite-env.d.ts      typed VITE_* config contract
```

The engine, director, presets, and UI modules will be added in M2–M4, following `docs/architecture.md`.

## Copyright policy

All visuals are generated mathematically at runtime. The repository contains no third-party images, video, music, or fonts, so nothing shown on stream carries copyright exposure.

## License

[MIT](LICENSE)
