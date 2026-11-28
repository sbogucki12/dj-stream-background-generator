import { lerp, type Rng } from '../util/rng';

/** Floats per palette: 4 × vec3 (a, b, c, d). */
export const PALETTE_FLOATS = 12;

/**
 * Cosine palette families: col(t) = a + b * cos(TAU * (c * t + d)).
 * `c` is integer-valued per channel, so palette(t) is 1-periodic in the shader
 * and presets can add any u_phase component to t without a seam.
 * `d` (channel phase offsets) is what gives each family its character.
 */
interface PaletteFamily {
  readonly name: string;
  readonly c: readonly [number, number, number];
  readonly d: readonly [number, number, number];
}

export const PALETTE_FAMILIES: readonly PaletteFamily[] = [
  { name: 'rainbow', c: [1, 1, 1], d: [0.0, 0.33, 0.67] },
  { name: 'neon', c: [1, 1, 1], d: [0.3, 0.2, 0.2] },
  { name: 'electric', c: [1, 1, 1], d: [0.8, 0.9, 0.3] },
  { name: 'vapor', c: [1, 1, 1], d: [0.0, 0.1, 0.2] },
  { name: 'acid', c: [2, 1, 1], d: [0.5, 0.2, 0.25] },
  { name: 'ocean', c: [1, 1, 1], d: [0.5, 0.6, 0.7] },
  { name: 'sunset', c: [1, 1, 2], d: [0.0, 0.15, 0.2] },
  { name: 'toxic', c: [1, 2, 1], d: [0.6, 0.0, 0.45] },
];

/**
 * Writes a random palette into `out` (length 12): a family, then small jitter
 * on its phases, a random rotation of the channel order, and a vivid
 * brightness/contrast. Returns the family name (for the HUD).
 */
export function generatePalette(rng: Rng, out: Float32Array): string {
  const fam = PALETTE_FAMILIES[Math.floor(rng() * PALETTE_FAMILIES.length)]!;
  const shift = Math.floor(rng() * 3); // rotate RGB roles for extra variety
  const a = lerp(0.48, 0.55, rng());
  const b = lerp(0.42, 0.5, rng()); // a + b <= ~1.05: vivid without hard clipping
  for (let ch = 0; ch < 3; ch++) {
    const src = (ch + shift) % 3;
    out[ch] = a;
    out[3 + ch] = b;
    out[6 + ch] = fam.c[src]!;
    out[9 + ch] = fam.d[src]! + lerp(-0.06, 0.06, rng());
  }
  return fam.name;
}
