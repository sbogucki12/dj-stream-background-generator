import { liquidMirror } from './liquidMirror/preset';
import { radialBloom } from './radialBloom/preset';
import type { ShaderPreset } from './types';

export const PRESETS: readonly ShaderPreset[] = [radialBloom, liquidMirror];
