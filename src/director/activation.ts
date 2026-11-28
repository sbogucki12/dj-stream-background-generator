import type { PresetInstance, ShaderPreset } from '../presets/types';
import { lerp, mulberry32, type Rng } from '../util/rng';
import { PALETTE_FLOATS, generatePalette } from './palettes';

/** Which of the two render targets an activation draws into. */
export type Slot = 0 | 1;

export interface Activation extends PresetInstance {
  readonly slot: Slot;
  /** Palette family name (HUD only). */
  readonly paletteName: string;
}

/**
 * Creates a fresh activation: a new integer seed drawn from the master RNG
 * drives the palette, params and u_seed, so a given ?seed= reproduces the whole
 * session's sequence. u_time starts at 0.0 (activatedAt = now).
 */
export function createActivation(preset: ShaderPreset, master: Rng, now: number, slot: Slot): Activation {
  const seedInt = Math.floor(master() * 4294967296) >>> 0;
  const rng = mulberry32(seedInt);
  const palette = new Float32Array(PALETTE_FLOATS);
  const paletteName = generatePalette(rng, palette);
  const keys = Object.keys(preset.params);
  const params = new Float32Array(keys.length);
  for (let i = 0; i < keys.length; i++) {
    const spec = preset.params[keys[i]!]!;
    params[i] = lerp(spec.min, spec.max, rng());
  }
  return { preset, activatedAt: now, seedInt, seed: rng(), palette, params, slot, paletteName };
}

/**
 * Same look (seed, palette, params), restarted clock, other slot. Used by the
 * self-crossfade that keeps u_time small when a preset is held for a long time.
 */
export function restartActivation(a: Activation, now: number): Activation {
  return { ...a, activatedAt: now, slot: a.slot === 0 ? 1 : 0 };
}
