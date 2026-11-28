export type ResourceKind = 'buffer' | 'program' | 'texture' | 'framebuffer';

export type ResourceCounts = Record<ResourceKind, number>;

/** A GL-backed resource. `value` is null while the context is lost or if building failed. */
export interface Resource<T> {
  readonly label: string;
  readonly kinds: readonly ResourceKind[];
  readonly value: T | null;
  readonly error: string | null;
}

interface Entry<T> {
  readonly label: string;
  readonly kinds: readonly ResourceKind[];
  value: T | null;
  error: string | null;
  readonly build: (gl: WebGLRenderingContext) => T;
  readonly destroy: (gl: WebGLRenderingContext, value: T) => void;
}

/**
 * Owns every GL object. Each entry keeps its *recipe* (build function) next to
 * the live handle, so after context loss everything is rebuilt from recipes
 * rather than from scattered state.
 *
 * Entries are rebuilt in creation order; create dependencies first.
 */
export class ResourceRegistry {
  private gl: WebGLRenderingContext | null = null;
  private readonly entries: Entry<unknown>[] = [];

  /**
   * Registers a resource. Builds it immediately if a live context is attached,
   * unless `deferred` is set — then it is built later via ensureBuilt() (e.g.
   * one shader program per idle frame) or by the next rebuildAll().
   */
  create<T>(
    label: string,
    kinds: readonly ResourceKind[],
    build: (gl: WebGLRenderingContext) => T,
    destroy: (gl: WebGLRenderingContext, value: T) => void,
    deferred = false,
  ): Resource<T> {
    const entry: Entry<T> = { label, kinds, value: null, error: null, build, destroy };
    this.entries.push(entry as Entry<unknown>);
    if (this.gl && !deferred) this.buildEntry(this.gl, entry as Entry<unknown>);
    return entry;
  }

  /**
   * Builds a not-yet-built resource now. Returns true if it is (now) live.
   * No-op while the context is lost, or if the last build failed.
   */
  ensureBuilt(resource: Resource<unknown>): boolean {
    const entry = resource as Entry<unknown>;
    if (entry.value !== null) return true;
    if (!this.gl || entry.error !== null || this.entries.indexOf(entry) < 0) return false;
    return this.buildEntry(this.gl, entry);
  }

  /** Deletes one resource and forgets its recipe. */
  release(resource: Resource<unknown>): void {
    const i = this.entries.indexOf(resource as Entry<unknown>);
    if (i < 0) return;
    const entry = this.entries[i]!;
    if (this.gl && entry.value !== null) entry.destroy(this.gl, entry.value);
    entry.value = null;
    this.entries.splice(i, 1);
  }

  /**
   * Context lost: drop every handle WITHOUT calling delete* (the GL objects are
   * already gone, and calling into a lost context is pointless).
   */
  invalidateAll(): void {
    this.gl = null;
    for (const e of this.entries) e.value = null;
  }

  /** Context restored (same or replacement context): rebuild from recipes. */
  rebuildAll(gl: WebGLRenderingContext): { built: number; failed: number } {
    this.gl = gl;
    let built = 0;
    let failed = 0;
    for (const e of this.entries) {
      if (this.buildEntry(gl, e)) built++;
      else failed++;
    }
    return { built, failed };
  }

  /** Deletes everything (page unload, HMR). Recipes are discarded too. */
  disposeAll(): void {
    const gl = this.gl;
    if (gl && !gl.isContextLost()) {
      // Reverse creation order: framebuffers before their textures, etc.
      for (let i = this.entries.length - 1; i >= 0; i--) {
        const e = this.entries[i]!;
        if (e.value !== null) e.destroy(gl, e.value);
        e.value = null;
      }
    }
    this.entries.length = 0;
    this.gl = null;
  }

  /** Live GL object counts. Must stay flat over a session (leak check). */
  counts(): ResourceCounts {
    const c: ResourceCounts = { buffer: 0, program: 0, texture: 0, framebuffer: 0 };
    for (const e of this.entries) {
      if (e.value === null) continue;
      for (const k of e.kinds) c[k]++;
    }
    return c;
  }

  /** Resources whose last build failed, with their error messages. */
  failures(): string[] {
    return this.entries.filter((e) => e.error !== null).map((e) => `${e.label}: ${e.error}`);
  }

  private buildEntry(gl: WebGLRenderingContext, entry: Entry<unknown>): boolean {
    try {
      entry.value = entry.build(gl);
      entry.error = null;
      return true;
    } catch (err) {
      entry.value = null;
      entry.error = err instanceof Error ? err.message : String(err);
      console.error(`[dj] failed to build ${entry.label}: ${entry.error}`);
      return false;
    }
  }
}
