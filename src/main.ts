import { loadConfig, type AppConfig } from './config/config';
import { PALETTE_FLOATS, generatePalette } from './director/palettes';
import { Clock } from './engine/Clock';
import { GLContext, type GLCaps, type RecoveryKind } from './engine/GLContext';
import { Renderer, type PresetSlot } from './engine/Renderer';
import { ResourceRegistry, type ResourceCounts } from './engine/ResourceRegistry';
import { PRESETS } from './presets';
import { TIER_RANK, type ShaderPreset } from './presets/types';
import { Controls } from './ui/Controls';
import { Overlay, showFallback } from './ui/Overlay';
import { lerp, mulberry32, randomSeed } from './util/rng';

const FADE_IN_SECONDS = 0.6;
const HUD_INTERVAL_SECONDS = 0.25;
const RESIZE_DEBOUNCE_MS = 250;
const FPS_WINDOW = 60;

/** Debug API exposed as window.__dj when debug is on (inspect from the console). */
export interface DebugApi {
  readonly config: AppConfig;
  caps(): GLCaps | null;
  counts(): ResourceCounts;
  stats(): Record<string, number | string | boolean>;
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

function pickPreset(config: AppConfig): ShaderPreset {
  const allowed = PRESETS.filter((p) => TIER_RANK[p.tier] <= TIER_RANK[config.maxTier]);
  const pool = allowed.length > 0 ? allowed : PRESETS;
  if (config.presetId) {
    const match = pool.filter((p) => p.id === config.presetId)[0];
    if (match) return match;
    console.warn(`[dj] ?preset=${config.presetId} not found; available: ${pool.map((p) => p.id).join(', ')}`);
  }
  return pool[0]!;
}

class App {
  private readonly registry = new ResourceRegistry();
  private readonly clock = new Clock();
  private readonly ctx: GLContext;
  private readonly overlay: Overlay;
  private readonly controls: Controls;
  private renderer: Renderer | null = null;
  private slot: PresetSlot | null = null;
  private rafId: number | null = null;
  private resizeTimer: number | null = null;
  private fadeStart = 0;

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
    this.ctx = new GLContext(canvas, {
      onLost: () => this.onLost(),
      onRecovered: (gl, caps, kind) => this.onRecovered(gl, caps, kind),
    });
    this.overlay = new Overlay(config.debug);
    this.controls = new Controls(
      {
        toggleHud: () => this.overlay.toggle(),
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
    this.renderer = new Renderer(this.registry);
    this.renderer.setContext(gl);
    this.slot = this.activate(pickPreset(this.config));
    this.applySize();

    window.addEventListener('resize', this.onResize, false);
    window.addEventListener('pagehide', this.onPageHide, false);
    if (this.config.debug) this.installDebugApi();

    console.info(
      `[dj] ${caps.contextName} ready | fragment ${caps.highp ? 'highp' : 'mediump'} | ` +
        `${caps.renderer} | max texture ${caps.maxTextureSize} | ` +
        `context-loss test ${caps.canSimulateLoss ? 'available' : 'UNAVAILABLE'}`,
    );
    console.info(`[dj] preset "${this.slot.preset.id}" seed=${this.slot.seed.toFixed(6)}`);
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
    this.overlay.dispose();
    this.registry.disposeAll();
    this.ctx.dispose();
    if (window.__dj) delete window.__dj;
  }

  /** Allocates everything a preset activation needs (never called per frame). */
  private activate(preset: ShaderPreset): PresetSlot {
    const renderer = this.renderer!;
    const seedInt = this.config.seed ?? randomSeed();
    const rng = mulberry32(seedInt);
    const palette = new Float32Array(PALETTE_FLOATS);
    generatePalette(rng, palette);
    const keys = Object.keys(preset.params);
    const params = new Float32Array(keys.length);
    keys.forEach((k, i) => {
      const spec = preset.params[k]!;
      params[i] = lerp(spec.min, spec.max, rng());
    });
    return {
      preset,
      program: renderer.programFor(preset),
      activatedAt: this.clock.elapsed, // u_time starts at 0.0
      seed: rng(),
      palette,
      params,
    };
  }

  private readonly frame = (nowMs: number): void => {
    this.rafId = window.requestAnimationFrame(this.frame);
    // The clock keeps running while the context is lost, so visuals resume in time.
    this.clock.tick(nowMs);
    this.recordFrame(this.clock.dt);

    const renderer = this.renderer;
    const slot = this.slot;
    if (!this.ctx.lost && renderer && slot) {
      const t = this.clock.elapsed;
      const f = (t - this.fadeStart) / FADE_IN_SECONDS;
      const fade = f >= 1 ? 1 : f <= 0 ? 0 : f * f * (3 - 2 * f);
      // M2: single preset → target A, presented with mix 0. M3 adds B + crossfade.
      if (renderer.drawPreset(slot, renderer.targetA, t, 1)) {
        renderer.present(renderer.targetA, renderer.targetA, 0, fade);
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

  private onLost(): void {
    this.lossStartedMs = performance.now();
    this.registry.invalidateAll();
    if (this.renderer) this.renderer.setContext(null);
  }

  private onRecovered(gl: WebGLRenderingContext, caps: GLCaps, kind: RecoveryKind): void {
    const { built, failed } = this.registry.rebuildAll(gl);
    if (this.renderer) this.renderer.setContext(gl);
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
    if (this.renderer) this.renderer.resize(w, h, this.config.renderScale);
    this.overlay.layout();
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

  private stats(): Record<string, number | string | boolean> {
    const avgDt = this.frameSum / FPS_WINDOW;
    const slot = this.slot;
    const local = slot ? (this.clock.elapsed - slot.activatedAt) * (slot.preset.timeScale ?? 1) : 0;
    const r = this.renderer;
    return {
      fps: avgDt > 0 ? Math.round(1 / avgDt) : 0,
      frameMs: Math.round(avgDt * 10000) / 10,
      uptimeSeconds: Math.round(this.clock.elapsed),
      presetTime: Math.round(local * 100) / 100,
      preset: slot ? slot.preset.id : 'none',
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
    const caps = this.ctx.caps;
    const c = this.registry.counts();
    const failures = this.registry.failures();
    const lines = [
      `${s['fps']} fps  ${s['frameMs']} ms`,
      `preset   ${s['preset']}  t=${s['presetTime']}s`,
      `uptime   ${formatDuration(this.clock.elapsed)}`,
      `canvas   ${s['canvas']}  target ${s['target']} (x${this.config.renderScale})`,
      `gl       ${caps ? `${caps.contextName} ${caps.highp ? 'highp' : 'MEDIUMP'}` : '-'}`,
      `gpu      ${caps ? caps.renderer : '-'}`,
      `gl objs  buf ${c.buffer}  prog ${c.program}  tex ${c.texture}  fbo ${c.framebuffer}`,
      `context  ${this.ctx.lost ? 'LOST' : 'ok'}  losses ${s['losses']}  restores ${s['restores']}  replaced ${s['canvasReplacements']}`,
    ];
    if (this.ctx.lossCount > 0) lines.push(`recovery ${s['lastRecoveryMs']} ms`);
    if (failures.length > 0) lines.push(`ERRORS   ${failures.join(' | ')}`);
    lines.push(this.config.debug ? 'H hud  Shift+L lose+restore  Shift+K lose (watchdog)' : 'H hud');
    return lines.join('\n');
  }

  private installDebugApi(): void {
    window.__dj = {
      config: this.config,
      caps: () => this.ctx.caps,
      counts: () => this.registry.counts(),
      stats: () => this.stats(),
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
