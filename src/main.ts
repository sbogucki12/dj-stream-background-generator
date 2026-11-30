import { loadConfig, type AppConfig } from './config/config';
import type { Slot } from './director/activation';
import {
  Director,
  SELF_CROSSFADE_HIGHP,
  SELF_CROSSFADE_MEDIUMP,
  type ProgramProvider,
  type ProgramStatus,
} from './director/Director';
import { Playlist } from './director/Playlist';
import { Clock } from './engine/Clock';
import { GLContext, type GLCaps, type RecoveryKind } from './engine/GLContext';
import { QUALITY_LEVELS, QualityGovernor } from './engine/QualityGovernor';
import { Renderer } from './engine/Renderer';
import { ResourceRegistry, type Resource, type ResourceCounts } from './engine/ResourceRegistry';
import type { RenderTarget } from './engine/RenderTarget';
import { PRESETS } from './presets';
import { TIER_RANK, type ShaderPreset } from './presets/types';
import { Controls } from './ui/Controls';
import { Kiosk } from './ui/Kiosk';
import { Overlay, showFallback } from './ui/Overlay';
import { mulberry32, randomSeed } from './util/rng';

const FADE_IN_SECONDS = 0.6;
const HUD_INTERVAL_SECONDS = 0.25;
const RESIZE_DEBOUNCE_MS = 250;
const FPS_WINDOW = 60;
/** Debug mode logs a perf line this often (the HUD may be hidden behind the TV address bar). */
const PERF_LOG_SECONDS = 30;
/** Frames this soon after boot / recovery are not representative for the governor. */
const GOVERNOR_WARMUP_SECONDS = 1;

/** Debug API exposed as window.__dj when debug is on (inspect from the console). */
export interface DebugApi {
  readonly config: AppConfig;
  caps(): GLCaps | null;
  counts(): ResourceCounts;
  stats(): Record<string, number | string | boolean>;
  director(): Record<string, number | string | boolean | null>;
  next(): void;
  prev(): void;
  pause(): boolean;
  newPalette(): void;
  governor(): Record<string, number | string | boolean>;
  /** Force a quality level 0–3 (disables automatic changes). */
  setQualityLevel(level: number): void;
  /** Override the self-crossfade threshold (seconds) to test it quickly. */
  setSelfCrossfadeAfter(seconds: number): void;
  loseContext(restoreAfterMs?: number | null): boolean;
}

declare global {
  interface Window {
    __dj?: DebugApi;
  }
}

function formatDuration(seconds: number): string {
  const s = Math.floor(seconds);
  const pad = (n: number): string => (n < 10 ? `0${n}` : String(n));
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

function round(n: number, places: number): number {
  const f = Math.pow(10, places);
  return Math.round(n * f) / f;
}

class App {
  private readonly registry = new ResourceRegistry();
  private readonly clock = new Clock();
  private readonly ctx: GLContext;
  private readonly overlay: Overlay;
  private readonly controls: Controls;
  private readonly kiosk: Kiosk;
  private readonly governor: QualityGovernor;
  private readonly pool: readonly ShaderPreset[];
  private renderer: Renderer | null = null;
  private director: Director | null = null;
  /** Programs waiting to be compiled, one per idle frame. */
  private readonly compileQueue: Resource<unknown>[] = [];
  private rafId: number | null = null;
  private resizeTimer: number | null = null;
  private fadeStart = 0;
  /** Whether each target holds a valid rendered frame (needed for freeze-outgoing). */
  private readonly targetValid: [boolean, boolean] = [false, false];
  private qualityApplyPending = false;
  private perfTimer = 0;

  private readonly frameTimes = new Float32Array(FPS_WINDOW);
  private frameIndex = 0;
  private frameSum = 0;
  private hudTimer = 0;
  private lastRecoveryMs = 0;
  private lossStartedMs = 0;

  constructor(
    private readonly config: AppConfig,
    canvas: HTMLCanvasElement,
  ) {
    const allowed = PRESETS.filter((p) => TIER_RANK[p.tier] <= TIER_RANK[config.maxTier]);
    this.pool = allowed.length > 0 ? allowed : PRESETS;
    this.ctx = new GLContext(canvas, {
      onLost: () => this.onLost(),
      onRecovered: (gl, caps, kind) => this.onRecovered(gl, caps, kind),
    });
    this.overlay = new Overlay(config.debug);
    this.kiosk = new Kiosk();
    this.governor = new QualityGovernor(config.governor);
    this.controls = new Controls(
      {
        next: () => this.director && this.director.requestNext(),
        previous: () => this.director && this.director.requestPrevious(),
        togglePause: () => this.togglePause(),
        newPalette: () => this.director && this.director.requestReseed(),
        toggleHud: () => this.overlay.toggle(),
        toggleFullscreen: () => this.kiosk.toggleFullscreen(),
        simulateLoss: () => this.simulateLoss(1000),
        simulateLossNoRestore: () => this.simulateLoss(null),
      },
      config.debug,
    );
  }

  start(): boolean {
    if (!this.ctx.init() || !this.ctx.gl || !this.ctx.caps) {
      showFallback('WebGL is not available in this browser.');
      console.error('[dj] WebGL unavailable');
      return false;
    }
    const gl = this.ctx.gl;
    const caps = this.ctx.caps;
    this.registry.rebuildAll(gl);
    const renderer = new Renderer(this.registry);
    renderer.setContext(gl);
    this.renderer = renderer;

    const masterSeed = this.config.seed ?? randomSeed();
    const rng = mulberry32(masterSeed);
    const playlist = new Playlist(this.pool, rng);
    let first = playlist.first(this.config.presetId);

    // The first program is compiled synchronously so the very first frame has
    // content; if it fails, fall through the playlist until one builds.
    for (let i = 0; i < this.pool.length; i++) {
      this.registry.ensureBuilt(renderer.programFor(first));
      if (renderer.programStatus(first) === 'ready') break;
      playlist.markFailed(first);
      first = playlist.pickNext(first.id);
    }

    const programs: ProgramProvider = {
      status: (p) => this.programStatus(p),
      request: (p) => this.requestProgram(p, true),
    };
    const director = new Director(playlist, programs, this.config, rng, first, this.clock.elapsed);
    director.selfCrossfadeAfter = caps.highp ? SELF_CROSSFADE_HIGHP : SELF_CROSSFADE_MEDIUMP;
    this.director = director;

    // Every other program compiles one per idle frame, long before it is needed.
    for (const p of this.pool) this.requestProgram(p, false);

    this.applySize();
    window.addEventListener('resize', this.onResize, false);
    window.addEventListener('pagehide', this.onPageHide, false);
    if (this.config.debug) this.installDebugApi();

    console.info(
      `[dj] ${caps.contextName} ready | fragment ${caps.highp ? 'highp' : 'mediump'} | ` +
        `${caps.renderer} | max texture ${caps.maxTextureSize} | ` +
        `context-loss test ${caps.canSimulateLoss ? 'available' : 'UNAVAILABLE'}`,
    );
    console.info(
      `[dj] seed=${masterSeed} | presets ${this.pool.map((p) => p.id).join(', ')} | ` +
        `cycle ${this.config.cycleSeconds}s fade ${this.config.fadeSeconds}s | scale ${this.config.renderScale} | ` +
        `governor ${this.config.governor ? 'on' : 'off'} | first "${first.id}"`,
    );
    const failures = this.registry.failures();
    if (failures.length > 0) console.error(`[dj] resource failures:\n  ${failures.join('\n  ')}`);

    this.fadeStart = this.clock.elapsed;
    this.rafId = window.requestAnimationFrame(this.frame);
    return true;
  }

  dispose(): void {
    if (this.rafId !== null) window.cancelAnimationFrame(this.rafId);
    if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
    this.rafId = null;
    window.removeEventListener('resize', this.onResize, false);
    window.removeEventListener('pagehide', this.onPageHide, false);
    this.controls.dispose();
    this.kiosk.dispose();
    this.overlay.dispose();
    this.registry.disposeAll();
    this.ctx.dispose();
    if (window.__dj) delete window.__dj;
  }

  private programStatus(p: ShaderPreset): ProgramStatus {
    return this.renderer ? this.renderer.programStatus(p) : 'pending';
  }

  /** Queues a preset's program for idle-frame compilation (urgent = front of queue). */
  private requestProgram(p: ShaderPreset, urgent: boolean): void {
    if (!this.renderer || this.programStatus(p) !== 'pending') return;
    const res = this.renderer.programFor(p);
    const i = this.compileQueue.indexOf(res);
    if (i >= 0) {
      if (!urgent) return;
      this.compileQueue.splice(i, 1);
    }
    if (urgent) this.compileQueue.unshift(res);
    else this.compileQueue.push(res);
  }

  private target(slot: Slot): RenderTarget {
    return slot === 0 ? this.renderer!.targetA : this.renderer!.targetB;
  }

  private readonly frame = (nowMs: number): void => {
    this.rafId = window.requestAnimationFrame(this.frame);
    // The clock and Director keep running while the context is lost, so
    // visuals resume in time and in sequence.
    this.clock.tick(nowMs);
    this.recordFrame(this.clock.dt);

    const renderer = this.renderer;
    const director = this.director;
    if (renderer && director) {
      const t = this.clock.elapsed;
      director.tick(t);

      let compiled = false;
      if (!this.ctx.lost) {
        const crossfading = director.state === 'crossfade';

        // Compile at most one queued program per frame, never during a
        // crossfade (a compile hitch mid-fade would be visible).
        if (!crossfading && this.compileQueue.length > 0) {
          this.registry.ensureBuilt(this.compileQueue.shift()!);
          compiled = true;
        }
        // Render-scale changes reallocate targets, so apply them between fades only.
        if (this.qualityApplyPending && !crossfading) {
          this.qualityApplyPending = false;
          this.applySize();
        }

        const f = (t - this.fadeStart) / FADE_IN_SECONDS;
        const fade = f >= 1 ? 1 : f <= 0 ? 0 : f * f * (3 - 2 * f);
        const cur = director.current;
        const front = this.target(cur.slot);
        // Freeze-outgoing (lowest quality level): during a fade, keep showing the
        // outgoing preset's last frame instead of re-rendering it — but only if
        // that target really holds a frame (not right after a resize/restore).
        const freeze = crossfading && this.governor.current.freezeOutgoing && this.targetValid[cur.slot];
        if (!freeze && renderer.drawPreset(cur, front, t, 1)) this.targetValid[cur.slot] = true;

        const inc = director.incoming;
        if (inc && renderer.drawPreset(inc, this.target(inc.slot), t, 1)) {
          this.targetValid[inc.slot] = true;
          renderer.present(front, this.target(inc.slot), director.mix, fade);
        } else {
          renderer.present(front, front, 0, fade);
        }
      }

      const eligible = !this.ctx.lost && !compiled && t - this.fadeStart > GOVERNOR_WARMUP_SECONDS;
      if (this.governor.sample(this.clock.dt, t, eligible)) this.qualityApplyPending = true;
    }

    if (this.config.debug) {
      this.perfTimer += this.clock.dt;
      if (this.perfTimer >= PERF_LOG_SECONDS) {
        this.perfTimer = 0;
        const s = this.stats();
        console.info(
          `[dj] perf: ${s['fps']} fps | frame EMA ${this.governor.emaMs.toFixed(1)} ms | quality L${this.governor.level} ` +
            `x${this.effectiveScale().toFixed(2)} | target ${s['target']} | ${this.director ? this.director.current.preset.id : '-'}`,
        );
      }
    }

    this.hudTimer += this.clock.dt;
    if (this.hudTimer >= HUD_INTERVAL_SECONDS) {
      this.hudTimer = 0;
      if (this.overlay.isVisible) this.overlay.setText(this.hudText());
    }
  };

  private recordFrame(dt: number): void {
    if (dt <= 0) return;
    this.frameSum += dt - (this.frameTimes[this.frameIndex] ?? 0);
    this.frameTimes[this.frameIndex] = dt;
    this.frameIndex = (this.frameIndex + 1) % FPS_WINDOW;
  }

  private togglePause(): boolean {
    if (!this.director) return false;
    const paused = this.director.togglePause(this.clock.elapsed);
    console.info(`[dj] auto-cycling ${paused ? 'paused' : 'resumed'}`);
    return paused;
  }

  private onLost(): void {
    this.lossStartedMs = performance.now();
    this.registry.invalidateAll();
    if (this.renderer) this.renderer.setContext(null);
  }

  private onRecovered(gl: WebGLRenderingContext, caps: GLCaps, kind: RecoveryKind): void {
    // rebuildAll also compiles every queued program, so the queue is moot.
    const { built, failed } = this.registry.rebuildAll(gl);
    this.compileQueue.length = 0;
    if (this.renderer) this.renderer.setContext(gl);
    if (this.director) this.director.selfCrossfadeAfter = caps.highp ? SELF_CROSSFADE_HIGHP : SELF_CROSSFADE_MEDIUMP;
    this.applySize();
    this.fadeStart = this.clock.elapsed;
    this.lastRecoveryMs = Math.round(performance.now() - this.lossStartedMs);
    const log = failed > 0 ? console.error : console.info;
    log(
      `[dj] context ${kind} after ${this.lastRecoveryMs} ms | rebuilt ${built} resources, ${failed} failed | ` +
        `fragment ${caps.highp ? 'highp' : 'mediump'}`,
    );
  }

  private simulateLoss(restoreAfterMs: number | null): boolean {
    const ok = this.ctx.simulateLoss(restoreAfterMs);
    if (!ok) console.warn('[dj] context-loss test unavailable (no WEBGL_lose_context, or already lost)');
    return ok;
  }

  private applySize(): void {
    const canvas = this.ctx.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, this.config.dprCap);
    const maxDim = this.ctx.caps ? Math.min(this.ctx.caps.maxViewport[0], this.ctx.caps.maxTextureSize) : 4096;
    const w = Math.max(1, Math.min(maxDim, Math.round(window.innerWidth * dpr)));
    const h = Math.max(1, Math.min(maxDim, Math.round(window.innerHeight * dpr)));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    if (this.renderer) this.renderer.resize(w, h, this.effectiveScale());
    // Storage may have been reallocated: neither target holds a valid frame.
    this.targetValid[0] = false;
    this.targetValid[1] = false;
    this.overlay.layout();
  }

  /** Configured render scale × the governor's current quality factor. */
  private effectiveScale(): number {
    return this.config.renderScale * this.governor.current.scaleFactor;
  }

  private governorInfo(): Record<string, number | string | boolean> {
    const g = this.governor;
    return {
      enabled: g.enabled,
      level: g.level,
      maxLevel: QUALITY_LEVELS.length - 1,
      scale: round(this.effectiveScale(), 3),
      freezeOutgoing: g.current.freezeOutgoing,
      emaMs: round(g.emaMs, 1),
      changes: g.changes,
    };
  }

  private readonly onResize = (): void => {
    if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => {
      this.resizeTimer = null;
      this.applySize();
    }, RESIZE_DEBOUNCE_MS);
  };

  private readonly onPageHide = (): void => {
    this.dispose();
  };

  private directorInfo(): Record<string, number | string | boolean | null> {
    const d = this.director;
    if (!d) return {};
    const t = this.clock.elapsed;
    const next = d.nextPreset;
    return {
      state: d.state,
      current: d.current.preset.id,
      currentSlot: d.current.slot,
      currentSeed: d.current.seedInt,
      palette: d.current.paletteName,
      next: next ? next.id : null,
      mix: round(d.mix, 3),
      fadeProgress: round(d.fadeProgress(t), 3),
      holdRemaining: d.paused ? -1 : round(Math.max(0, d.holdRemaining(t)), 1),
      presetTime: round(d.currentLocalTime(t), 2),
      paused: d.paused,
      transitions: d.transitions,
      selfCrossfades: d.selfCrossfades,
      abandonedCandidates: d.abandonedCandidates,
      compileQueue: this.compileQueue.length,
    };
  }

  private stats(): Record<string, number | string | boolean> {
    const avgDt = this.frameSum / FPS_WINDOW;
    const r = this.renderer;
    return {
      fps: avgDt > 0 ? Math.round(1 / avgDt) : 0,
      frameMs: round(avgDt * 1000, 1),
      uptimeSeconds: Math.round(this.clock.elapsed),
      contextLost: this.ctx.lost,
      losses: this.ctx.lossCount,
      restores: this.ctx.restoreCount,
      canvasReplacements: this.ctx.replaceCount,
      lastRecoveryMs: this.lastRecoveryMs,
      canvas: `${this.ctx.canvas.width}x${this.ctx.canvas.height}`,
      target: r ? `${r.targetA.width}x${r.targetA.height}` : '-',
    };
  }

  private hudText(): string {
    const s = this.stats();
    const d = this.directorInfo();
    const caps = this.ctx.caps;
    const c = this.registry.counts();
    const failures = this.registry.failures();
    const programs = this.pool
      .map((p) => {
        const st = this.programStatus(p);
        return `${p.id} ${st === 'ready' ? 'ok' : st === 'failed' ? 'FAILED' : '...'}`;
      })
      .join('  ');

    let director: string;
    if (d['state'] === 'crossfade') {
      director = `CROSSFADE ${Math.round(Number(d['fadeProgress']) * 100)}%  ${d['current']} -> ${d['next']}`;
    } else if (d['paused']) {
      director = `PAUSED   ${d['current']}${d['state'] === 'prewarm' ? `  (skip -> ${d['next']})` : ''}`;
    } else {
      director = `${String(d['state']).toUpperCase()}  ${d['current']}  next in ${d['holdRemaining']}s${
        d['next'] ? ` -> ${d['next']}` : ''
      }`;
    }

    const lines = [
      `${s['fps']} fps  ${s['frameMs']} ms`,
      `director ${director}`,
      `preset   t=${d['presetTime']}s  palette ${d['palette']}  seed ${d['currentSeed']}  slot ${d['currentSlot'] === 0 ? 'A' : 'B'}`,
      `programs ${programs}${Number(d['compileQueue']) > 0 ? `  (queue ${d['compileQueue']})` : ''}`,
      `cycles   ${d['transitions']} transitions  ${d['selfCrossfades']} self-fades`,
      `uptime   ${formatDuration(this.clock.elapsed)}`,
      `canvas   ${s['canvas']}  target ${s['target']} (x${this.effectiveScale().toFixed(2)})`,
      `quality  L${this.governor.level}/${QUALITY_LEVELS.length - 1}  frame EMA ${this.governor.emaMs.toFixed(1)} ms${
        this.governor.current.freezeOutgoing ? '  freeze-outgoing' : ''
      }  (governor ${this.governor.enabled ? 'on' : 'off'})`,
      `kiosk    fullscreen ${this.kiosk.isFullscreen() ? 'on' : this.kiosk.fullscreenSupported ? 'off' : 'n/a'}  wake lock ${this.kiosk.wakeLockStatus}`,
      `gl       ${caps ? `${caps.contextName} ${caps.highp ? 'highp' : 'MEDIUMP'}` : '-'}`,
      `gpu      ${caps ? caps.renderer : '-'}`,
      `gl objs  buf ${c.buffer}  prog ${c.program}  tex ${c.texture}  fbo ${c.framebuffer}`,
      `context  ${this.ctx.lost ? 'LOST' : 'ok'}  losses ${s['losses']}  restores ${s['restores']}  replaced ${s['canvasReplacements']}`,
    ];
    if (this.ctx.lossCount > 0) lines.push(`recovery ${s['lastRecoveryMs']} ms`);
    if (failures.length > 0) lines.push(`ERRORS   ${failures.join(' | ')}`);
    lines.push(
      this.config.debug
        ? 'Space/-> next  <- prev  P pause  C palette  F/click fullscreen  H hud  Shift+L/K context loss'
        : 'Space/-> next  <- prev  P pause  C palette  F/click fullscreen  H hud',
    );
    return lines.join('\n');
  }

  private installDebugApi(): void {
    window.__dj = {
      config: this.config,
      caps: () => this.ctx.caps,
      counts: () => this.registry.counts(),
      stats: () => this.stats(),
      director: () => this.directorInfo(),
      next: () => this.director && this.director.requestNext(),
      prev: () => this.director && this.director.requestPrevious(),
      pause: () => this.togglePause(),
      newPalette: () => this.director && this.director.requestReseed(),
      governor: () => this.governorInfo(),
      setQualityLevel: (level: number) => {
        if (this.governor.force(level, this.clock.elapsed)) this.qualityApplyPending = true;
      },
      setSelfCrossfadeAfter: (seconds: number) => {
        // Below ~1 s (or NaN/Infinity) the Director would self-fade back to back or never.
        if (!this.director || typeof seconds !== 'number' || !isFinite(seconds) || seconds < 1) {
          console.warn('[dj] setSelfCrossfadeAfter expects a finite number of seconds >= 1');
          return;
        }
        this.director.selfCrossfadeAfter = seconds;
      },
      loseContext: (restoreAfterMs: number | null = 1000) => this.simulateLoss(restoreAfterMs),
    };
  }
}

function bootstrap(): void {
  const canvas = document.getElementById('stage');
  if (!(canvas instanceof HTMLCanvasElement)) return;
  const { config, warnings } = loadConfig();
  for (const w of warnings) console.warn(`[dj] config: ${w}`);
  const app = new App(config, canvas);
  app.start();

  // pagehide disposes all GL resources. If the browser later restores this page
  // from the back/forward cache, the app is gone, so start fresh.
  window.addEventListener('pageshow', (e: PageTransitionEvent) => {
    if (e.persisted) window.location.reload();
  });

  if (import.meta.hot) {
    import.meta.hot.dispose(() => app.dispose());
  }
}

bootstrap();
