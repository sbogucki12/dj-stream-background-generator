/** No restore within this window → replace the canvas with a fresh one. */
export const RESTORE_WATCHDOG_MS = 3000;

export interface GLCaps {
  /** 'webgl' or the pre-standard 'experimental-webgl' some old TV browsers expose. */
  readonly contextName: string;
  readonly highp: boolean;
  readonly renderer: string;
  readonly vendor: string;
  readonly version: string;
  readonly glsl: string;
  readonly maxTextureSize: number;
  readonly maxViewport: readonly [number, number];
  readonly canSimulateLoss: boolean;
}

export type RecoveryKind = 'restored' | 'replaced';

export interface GLContextEvents {
  /** Context gone. Stop issuing GL calls; keep clock/director running. */
  onLost(): void;
  /** A usable context exists again (same one restored, or a new canvas). */
  onRecovered(gl: WebGLRenderingContext, caps: GLCaps, kind: RecoveryKind): void;
}

const ATTRIBUTES: WebGLContextAttributes = {
  alpha: false,
  antialias: false,
  depth: false,
  stencil: false,
  premultipliedAlpha: false,
  preserveDrawingBuffer: false,
  powerPreference: 'high-performance',
  failIfMajorPerformanceCaveat: false,
};

function createContext(canvas: HTMLCanvasElement): { gl: WebGLRenderingContext; name: string } | null {
  for (const name of ['webgl', 'experimental-webgl']) {
    try {
      const gl = canvas.getContext(name, ATTRIBUTES) as WebGLRenderingContext | null;
      if (gl) return { gl, name };
    } catch {
      // Some old browsers throw instead of returning null.
    }
  }
  return null;
}

function probe(gl: WebGLRenderingContext, contextName: string, loseExt: WEBGL_lose_context | null): GLCaps {
  const fmt = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
  let renderer = String(gl.getParameter(gl.RENDERER));
  let vendor = String(gl.getParameter(gl.VENDOR));
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  if (dbg) {
    renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL));
    vendor = String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL));
  }
  const vp = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
  return {
    contextName,
    highp: !!fmt && fmt.precision > 0,
    renderer,
    vendor,
    version: String(gl.getParameter(gl.VERSION)),
    glsl: String(gl.getParameter(gl.SHADING_LANGUAGE_VERSION)),
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
    maxViewport: [vp[0] ?? 0, vp[1] ?? 0],
    canSimulateLoss: !!loseExt,
  };
}

/**
 * WebGL1 context lifecycle: creation (with experimental-webgl fallback),
 * webglcontextlost / webglcontextrestored handling, and a watchdog that swaps
 * in a brand-new <canvas> when a driver never fires "restored".
 */
export class GLContext {
  gl: WebGLRenderingContext | null = null;
  caps: GLCaps | null = null;
  lost = false;
  lossCount = 0;
  restoreCount = 0;
  replaceCount = 0;

  private canvasEl: HTMLCanvasElement;
  private loseExt: WEBGL_lose_context | null = null;
  private watchdog: number | null = null;
  private simulatedRestore: number | null = null;
  private disposed = false;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly events: GLContextEvents,
  ) {
    this.canvasEl = canvas;
  }

  get canvas(): HTMLCanvasElement {
    return this.canvasEl;
  }

  /** Creates the initial context. Returns false if WebGL is unavailable. */
  init(): boolean {
    this.attach(this.canvasEl);
    return this.acquire();
  }

  /**
   * Debug: force a context loss via WEBGL_lose_context. With `restoreAfterMs`
   * the context is restored after that delay; with null it is never restored,
   * which exercises the canvas-replacement watchdog.
   */
  simulateLoss(restoreAfterMs: number | null): boolean {
    const ext = this.loseExt;
    if (!ext || this.lost) return false;
    ext.loseContext();
    if (restoreAfterMs !== null) {
      this.simulatedRestore = window.setTimeout(() => {
        this.simulatedRestore = null;
        try {
          ext.restoreContext();
        } catch (err) {
          console.warn('[dj] restoreContext failed; watchdog will replace the canvas', err);
        }
      }, restoreAfterMs);
    }
    return true;
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimers();
    this.detach(this.canvasEl);
  }

  private acquire(): boolean {
    const created = createContext(this.canvasEl);
    if (!created) return false;
    this.gl = created.gl;
    // Must be fetched while the context is alive; getExtension returns null after loss.
    this.loseExt = created.gl.getExtension('WEBGL_lose_context');
    this.caps = probe(created.gl, created.name, this.loseExt);
    this.lost = created.gl.isContextLost();
    return true;
  }

  private readonly handleLost = (e: Event): void => {
    // Required: without preventDefault the browser will never restore the context.
    e.preventDefault();
    if (this.lost) return;
    this.lost = true;
    this.lossCount++;
    console.warn(`[dj] WebGL context lost (#${this.lossCount})`);
    this.events.onLost();
    this.armWatchdog();
  };

  private readonly handleRestored = (): void => {
    if (this.disposed) return;
    this.clearTimers();
    const gl = this.gl;
    if (!gl) return;
    this.lost = false;
    this.restoreCount++;
    // Extensions must be re-requested on a restored context.
    this.loseExt = gl.getExtension('WEBGL_lose_context');
    this.caps = probe(gl, this.caps ? this.caps.contextName : 'webgl', this.loseExt);
    this.events.onRecovered(gl, this.caps, 'restored');
  };

  private armWatchdog(): void {
    if (this.watchdog !== null) window.clearTimeout(this.watchdog);
    this.watchdog = window.setTimeout(() => {
      this.watchdog = null;
      if (this.disposed || !this.lost) return;
      this.replaceCanvas();
    }, RESTORE_WATCHDOG_MS);
  }

  private replaceCanvas(): void {
    const old = this.canvasEl;
    const fresh = document.createElement('canvas');
    fresh.id = old.id;
    fresh.className = old.className;
    this.detach(old);
    if (old.parentNode) old.parentNode.replaceChild(fresh, old);
    this.canvasEl = fresh;
    this.attach(fresh);
    this.gl = null;

    if (!this.acquire() || !this.gl || !this.caps || this.lost) {
      console.error('[dj] canvas replacement could not create a context; retrying');
      this.armWatchdog();
      return;
    }
    this.lost = false;
    this.replaceCount++;
    console.warn(`[dj] no restore within ${RESTORE_WATCHDOG_MS} ms; replaced canvas (#${this.replaceCount})`);
    this.events.onRecovered(this.gl, this.caps, 'replaced');
  }

  private attach(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('webglcontextlost', this.handleLost, false);
    canvas.addEventListener('webglcontextrestored', this.handleRestored, false);
  }

  private detach(canvas: HTMLCanvasElement): void {
    canvas.removeEventListener('webglcontextlost', this.handleLost, false);
    canvas.removeEventListener('webglcontextrestored', this.handleRestored, false);
  }

  private clearTimers(): void {
    if (this.watchdog !== null) window.clearTimeout(this.watchdog);
    if (this.simulatedRestore !== null) window.clearTimeout(this.simulatedRestore);
    this.watchdog = null;
    this.simulatedRestore = null;
  }
}
