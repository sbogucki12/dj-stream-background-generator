import type { ShaderPreset } from './types';
import { radialBloom } from './radialBloom/preset';

export const PRESETS: readonly ShaderPreset[] = [radialBloom];
