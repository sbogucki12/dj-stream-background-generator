import type { ShaderPreset } from '../presets/types';
import type { Rng } from '../util/rng';

/**
 * Shuffle-bag ordering over the allowed presets: every preset plays once per
 * round in random order, never the same one twice in a row (when there are at
 * least two). Presets whose shaders fail to compile are dropped for the session.
 */
export class Playlist {
  private bag: ShaderPreset[] = [];
  private readonly failed: Record<string, true> = {};

  constructor(
    private readonly presets: readonly ShaderPreset[],
    private readonly rng: Rng,
  ) {
    if (presets.length === 0) throw new Error('Playlist needs at least one preset');
  }

  get size(): number {
    return this.available().length;
  }

  byId(id: string): ShaderPreset | null {
    return this.presets.filter((p) => p.id === id)[0] ?? null;
  }

  /** First preset: the requested id if usable, else a random one. */
  first(requestedId: string | null): ShaderPreset {
    if (requestedId) {
      const match = this.byId(requestedId);
      if (match) return match;
      console.warn(`[dj] ?preset=${requestedId} not found; available: ${this.presets.map((p) => p.id).join(', ')}`);
    }
    return this.pickNext(null);
  }

  /** Next preset, avoiding `currentId` when any alternative exists. */
  pickNext(currentId: string | null): ShaderPreset {
    const pool = this.available();
    if (pool.length === 0) {
      // Everything failed: keep showing the current preset (new seed) if we can.
      return (currentId ? this.byId(currentId) : null) ?? this.presets[0]!;
    }
    if (pool.length === 1) return pool[0]!;

    for (let attempts = 0; attempts < 2; attempts++) {
      while (this.bag.length > 0) {
        const p = this.bag.pop()!;
        if (p.id !== currentId && !this.failed[p.id]) return p;
      }
      this.refill();
    }
    // Unreachable with >= 2 available presets, but stay total.
    return pool.filter((p) => p.id !== currentId)[0] ?? pool[0]!;
  }

  markFailed(preset: ShaderPreset): void {
    if (this.failed[preset.id]) return;
    this.failed[preset.id] = true;
    console.error(`[dj] preset "${preset.id}" disabled for this session (shader failed to build)`);
  }

  isFailed(preset: ShaderPreset): boolean {
    return !!this.failed[preset.id];
  }

  private available(): ShaderPreset[] {
    return this.presets.filter((p) => !this.failed[p.id]);
  }

  private refill(): void {
    const bag = this.available();
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      const tmp = bag[i]!;
      bag[i] = bag[j]!;
      bag[j] = tmp;
    }
    this.bag = bag;
  }
}
