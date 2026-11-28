/** Phase periods (seconds) exposed to shaders as u_phase.xyzw. */
export const PHASE_PERIODS: readonly [number, number, number, number] = [8, 16, 32, 64];

/** Largest frame delta accepted, so stalls / tab sleep never cause a jump. */
export const MAX_DT_SECONDS = 0.1;

/**
 * Float64 master clock. JS numbers are doubles, so `elapsed` keeps sub-
 * microsecond precision for centuries; only small, preset-local values are
 * ever sent to the GPU as float32.
 */
export class Clock {
  /** Total animated seconds since start (float64, clamped deltas). */
  elapsed = 0;
  /** Last frame delta in seconds. */
  dt = 0;
  private lastMs: number | null = null;

  tick(nowMs: number): void {
    if (this.lastMs === null) {
      this.dt = 0;
    } else {
      const raw = (nowMs - this.lastMs) / 1000;
      this.dt = raw < 0 ? 0 : raw > MAX_DT_SECONDS ? MAX_DT_SECONDS : raw;
    }
    this.lastMs = nowMs;
    this.elapsed += this.dt;
  }
}

/**
 * Writes fract(localSeconds / period) for each phase period into `out` (len 4).
 * Computed in float64, so periodic motion is exact for any session length.
 */
export function writePhases(localSeconds: number, out: Float32Array): void {
  for (let i = 0; i < 4; i++) {
    const p = localSeconds / PHASE_PERIODS[i]!;
    out[i] = p - Math.floor(p);
  }
}
