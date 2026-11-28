import { kaleidoMandala } from './kaleidoMandala/preset';
import { liquidMirror } from './liquidMirror/preset';
import { nebulaFlow } from './nebulaFlow/preset';
import { neonTunnel } from './neonTunnel/preset';
import { radialBloom } from './radialBloom/preset';
import type { ShaderPreset } from './types';

/**
 * All presets. Tuned for an LG webOS TV (Mali-G52, highp) at render scale 0.5:
 * light = a few trig ops per pixel; medium = fixed-count loops / ~30 hashes.
 */
export const PRESETS: readonly ShaderPreset[] = [radialBloom, liquidMirror, kaleidoMandala, neonTunnel, nebulaFlow];
