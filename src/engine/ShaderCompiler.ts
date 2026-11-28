import type { ShaderPreset } from '../presets/types';
import prelude from '../presets/_prelude.glsl?raw';
import precision from './glsl/precision.glsl?raw';

/** Attribute location bound before linking, identical in every program. */
export const ATTRIB_POS = 0;

export interface LinkedProgram {
  readonly program: WebGLProgram;
  /** Active uniform locations by name (array uniforms stored without "[0]"). */
  readonly uniforms: Readonly<Record<string, WebGLUniformLocation>>;
}

export class ShaderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ShaderError';
  }
}

/** Full fragment source for a preset: precision + prelude + params + body. */
export function buildPresetFragment(preset: ShaderPreset): string {
  const paramDecls = Object.keys(preset.params)
    .map((key) => `uniform float u_p_${key};`)
    .join('\n');
  // `#line 1` makes driver error line numbers match the preset's frag.glsl.
  return `${precision}\n${prelude}\n${paramDecls}\n#line 1\n${preset.fragment}`;
}

/** Fragment source for engine-internal shaders (precision block only). */
export function buildEngineFragment(body: string): string {
  return `${precision}\n#line 1\n${body}`;
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
  label: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new ShaderError(`${label}: createShader returned null`);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? '(no info log)';
    gl.deleteShader(shader);
    throw new ShaderError(`${label} compile failed: ${log.trim()}`);
  }
  return shader;
}

/**
 * Compiles + links a program. Shaders are detached and deleted right after
 * linking, so the only live GL object left is the program itself.
 */
export function linkProgram(
  gl: WebGLRenderingContext,
  vertexSource: string,
  fragmentSource: string,
  label: string,
): LinkedProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSource, `${label} (vertex)`);
  let fs: WebGLShader;
  try {
    fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource, `${label} (fragment)`);
  } catch (err) {
    gl.deleteShader(vs);
    throw err;
  }

  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new ShaderError(`${label}: createProgram returned null`);
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.bindAttribLocation(program, ATTRIB_POS, 'a_pos');
  gl.linkProgram(program);

  gl.detachShader(program, vs);
  gl.detachShader(program, fs);
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? '(no info log)';
    gl.deleteProgram(program);
    throw new ShaderError(`${label} link failed: ${log.trim()}`);
  }

  const uniforms: Record<string, WebGLUniformLocation> = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    if (!info) continue;
    const loc = gl.getUniformLocation(program, info.name);
    if (loc) uniforms[info.name.replace(/\[0\]$/, '')] = loc;
  }
  return { program, uniforms };
}
