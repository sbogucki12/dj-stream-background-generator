import type { ShaderPreset } from '../presets/types';
import { writePhases } from './Clock';
import { RenderTarget } from './RenderTarget';
import type { Resource, ResourceRegistry } from './ResourceRegistry';
import { ATTRIB_POS, buildEngineFragment, buildPresetFragment, linkProgram, type LinkedProgram } from './ShaderCompiler';
import compositeFrag from './glsl/composite.frag?raw';
import fullscreenVert from './glsl/fullscreen.vert?raw';

/** Per-program uniform locations resolved once at link time (never per frame). */
interface PresetProgram {
  readonly linked: LinkedProgram;
  readonly time: WebGLUniformLocation | null;
  readonly phase: WebGLUniformLocation | null;
  readonly seed: WebGLUniformLocation | null;
  readonly resolution: WebGLUniformLocation | null;
  readonly palette: WebGLUniformLocation | null;
  readonly intensity: WebGLUniformLocation | null;
  /** Same order as Object.keys(preset.params). */
  readonly params: readonly (WebGLUniformLocation | null)[];
}

interface CompositeProgram {
  readonly linked: LinkedProgram;
  readonly mix: WebGLUniformLocation | null;
  readonly fade: WebGLUniformLocation | null;
}

/** A preset activation: everything that varies per activation, allocated once. */
export interface PresetSlot {
  readonly preset: ShaderPreset;
  readonly program: Resource<PresetProgram>;
  /** Master-clock time (s) when activated; u_time = (now - activatedAt) * timeScale. */
  activatedAt: number;
  /** Seed in [0, 1). */
  seed: number;
  /** 12 floats: cosine palette a, b, c, d. */
  readonly palette: Float32Array;
  /** Param values, same order as Object.keys(preset.params). */
  readonly params: Float32Array;
}

const FULLSCREEN_TRIANGLE = new Float32Array([-1, -1, 3, -1, -1, 3]);

/**
 * Executes render passes. Knows WebGL; knows nothing about *when* to switch
 * presets (that is the Director's job, M3).
 *
 *   preset → RenderTarget (render scale) → composite → canvas
 */
export class Renderer {
  private gl: WebGLRenderingContext | null = null;
  private readonly quad: Resource<WebGLBuffer>;
  private readonly composite: Resource<CompositeProgram>;
  private readonly programs: Record<string, Resource<PresetProgram>> = {};
  /** Two persistent targets; B is used for crossfades from M3 on. */
  readonly targetA: RenderTarget;
  readonly targetB: RenderTarget;
  private canvasW = 1;
  private canvasH = 1;
  private readonly phases = new Float32Array(4);

  constructor(private readonly registry: ResourceRegistry) {
    this.quad = registry.create<WebGLBuffer>(
      'buffer:fullscreen-triangle',
      ['buffer'],
      (gl) => {
        const buf = gl.createBuffer();
        if (!buf) throw new Error('createBuffer returned null');
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, FULLSCREEN_TRIANGLE, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        return buf;
      },
      (gl, buf) => gl.deleteBuffer(buf),
    );

    this.composite = registry.create<CompositeProgram>(
      'program:composite',
      ['program'],
      (gl) => {
        const linked = linkProgram(gl, fullscreenVert, buildEngineFragment(compositeFrag), 'composite');
        gl.useProgram(linked.program);
        const u = linked.uniforms;
        if (u['u_texA']) gl.uniform1i(u['u_texA'], 0);
        if (u['u_texB']) gl.uniform1i(u['u_texB'], 1);
        gl.useProgram(null);
        return { linked, mix: u['u_mix'] ?? null, fade: u['u_fade'] ?? null };
      },
      (gl, p) => gl.deleteProgram(p.linked.program),
    );

    this.targetA = new RenderTarget(registry, 'target:A', 1, 1);
    this.targetB = new RenderTarget(registry, 'target:B', 1, 1);
  }

  setContext(gl: WebGLRenderingContext | null): void {
    this.gl = gl;
  }

  /**
   * Returns the (cached) program for a preset, compiling it on first request.
   * Programs live for the whole session — no compile/delete churn per cycle.
   */
  programFor(preset: ShaderPreset): Resource<PresetProgram> {
    const cached = this.programs[preset.id];
    if (cached) return cached;
    const keys = Object.keys(preset.params);
    const res = this.registry.create<PresetProgram>(
      `program:${preset.id}`,
      ['program'],
      (gl) => {
        const linked = linkProgram(gl, fullscreenVert, buildPresetFragment(preset), preset.id);
        const u = linked.uniforms;
        return {
          linked,
          time: u['u_time'] ?? null,
          phase: u['u_phase'] ?? null,
          seed: u['u_seed'] ?? null,
          resolution: u['u_resolution'] ?? null,
          palette: u['u_palette'] ?? null,
          intensity: u['u_intensity'] ?? null,
          params: keys.map((k) => u[`u_p_${k}`] ?? null),
        };
      },
      (gl, p) => gl.deleteProgram(p.linked.program),
    );
    this.programs[preset.id] = res;
    return res;
  }

  /** Canvas backing-store size and offscreen render scale. */
  resize(canvasW: number, canvasH: number, renderScale: number): void {
    this.canvasW = canvasW;
    this.canvasH = canvasH;
    const w = Math.max(1, Math.round(canvasW * renderScale));
    const h = Math.max(1, Math.round(canvasH * renderScale));
    const gl = this.gl;
    if (!gl) return;
    this.targetA.resize(gl, w, h);
    this.targetB.resize(gl, w, h);
  }

  /** Renders one preset slot into a target. Returns false if not drawable. */
  drawPreset(slot: PresetSlot, target: RenderTarget, masterTime: number, intensity: number): boolean {
    const gl = this.gl;
    const prog = slot.program.value;
    const rt = target.resource.value;
    if (!gl || !prog || !rt || !this.bindQuad(gl)) return false;

    gl.bindFramebuffer(gl.FRAMEBUFFER, rt.framebuffer);
    gl.viewport(0, 0, target.width, target.height);
    gl.useProgram(prog.linked.program);

    const local = (masterTime - slot.activatedAt) * (slot.preset.timeScale ?? 1);
    writePhases(local, this.phases);
    gl.uniform1f(prog.time, local);
    gl.uniform4fv(prog.phase, this.phases);
    gl.uniform1f(prog.seed, slot.seed);
    gl.uniform2f(prog.resolution, target.width, target.height);
    gl.uniform3fv(prog.palette, slot.palette);
    gl.uniform1f(prog.intensity, intensity);
    for (let i = 0; i < prog.params.length; i++) {
      gl.uniform1f(prog.params[i] ?? null, slot.params[i] ?? 0);
    }

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  }

  /** Blends targets A/B (mix in [0,1], already eased) to the canvas with a global fade. */
  present(a: RenderTarget, b: RenderTarget, mix: number, fade: number): boolean {
    const gl = this.gl;
    const comp = this.composite.value;
    const ta = a.resource.value;
    const tb = b.resource.value;
    if (!gl || !comp || !ta || !tb || !this.bindQuad(gl)) return false;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvasW, this.canvasH);
    gl.useProgram(comp.linked.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, ta.texture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, tb.texture);
    gl.uniform1f(comp.mix, mix);
    gl.uniform1f(comp.fade, fade);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Unbind so the next preset pass never renders into a texture that is bound for sampling.
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return true;
  }

  private bindQuad(gl: WebGLRenderingContext): boolean {
    const buf = this.quad.value;
    if (!buf) return false;
    // No VAOs in baseline WebGL1: bind the attribute each pass (cheap: one buffer).
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(ATTRIB_POS);
    gl.vertexAttribPointer(ATTRIB_POS, 2, gl.FLOAT, false, 0, 0);
    return true;
  }
}
