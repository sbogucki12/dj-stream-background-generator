import type { Resource, ResourceRegistry } from './ResourceRegistry';

export interface RenderTargetHandles {
  readonly texture: WebGLTexture;
  readonly framebuffer: WebGLFramebuffer;
}

function allocateStorage(gl: WebGLRenderingContext, w: number, h: number): void {
  // RGBA / UNSIGNED_BYTE is the only color format guaranteed renderable in WebGL1.
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
}

function checkComplete(gl: WebGLRenderingContext, label: string): void {
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    throw new Error(`${label}: framebuffer incomplete (0x${status.toString(16)})`);
  }
}

/**
 * Offscreen color target (texture + framebuffer). Allocated once; resize()
 * re-specifies storage on the existing handles instead of reallocating objects.
 * NPOT-safe: CLAMP_TO_EDGE, LINEAR, no mipmaps.
 */
export class RenderTarget {
  readonly resource: Resource<RenderTargetHandles>;
  private w: number;
  private h: number;

  constructor(
    registry: ResourceRegistry,
    private readonly label: string,
    width: number,
    height: number,
  ) {
    this.w = width;
    this.h = height;
    this.resource = registry.create<RenderTargetHandles>(
      label,
      ['texture', 'framebuffer'],
      (gl) => this.build(gl),
      (gl, v) => {
        gl.deleteFramebuffer(v.framebuffer);
        gl.deleteTexture(v.texture);
      },
    );
  }

  get width(): number {
    return this.w;
  }

  get height(): number {
    return this.h;
  }

  resize(gl: WebGLRenderingContext, width: number, height: number): void {
    if (width === this.w && height === this.h) return;
    this.w = width;
    this.h = height;
    const v = this.resource.value;
    if (!v) return; // rebuilt at the new size on next restore
    gl.bindTexture(gl.TEXTURE_2D, v.texture);
    allocateStorage(gl, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, v.framebuffer);
    checkComplete(gl, this.label);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  private build(gl: WebGLRenderingContext): RenderTargetHandles {
    const texture = gl.createTexture();
    const framebuffer = gl.createFramebuffer();
    if (!texture || !framebuffer) {
      if (texture) gl.deleteTexture(texture);
      if (framebuffer) gl.deleteFramebuffer(framebuffer);
      throw new Error(`${this.label}: could not create texture/framebuffer`);
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    allocateStorage(gl, this.w, this.h);

    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    try {
      checkComplete(gl, this.label);
    } catch (err) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(framebuffer);
      gl.deleteTexture(texture);
      throw err;
    }
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return { texture, framebuffer };
  }
}
