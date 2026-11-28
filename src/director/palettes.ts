import { lerp, type Rng } from '../util/rng';

/** Floats per palette: 4 × vec3 (a, b, c, d). */
export const PALETTE_FLOATS = 12;

/**
 * Writes a random cosine palette into `out` (length 12).
 *
 * `c` (frequency) is restricted to integers so palette(t) is 1-periodic in the
 * shader; presets can add any u_phase component to t without a visible seam
 * when the phase wraps.
 */
export function generatePalette(rng: Rng, out: Float32Array): void {
  for (let ch = 0; ch < 3; ch++) {
    out[ch] = lerp(0.45, 0.6, rng()); // a: brightness offset
    out[3 + ch] = lerp(0.35, 0.5, rng()); // b: amplitude
    out[6 + ch] = rng() < 0.75 ? 1 : 2; // c: integer frequency
    out[9 + ch] = rng(); // d: phase
  }
}
