import type { ShaderPreset } from '../types';
import fragment from './frag.glsl?raw';

export const kaleidoMandala: ShaderPreset = {
  id: 'kaleido-mandala',
  name: 'Kaleido Mandala',
  tier: 'medium',
  fragment,
  params: {
    segments: { min: 6, max: 12, default: 8 },
    zoom: { min: 1.6, max: 2.6, default: 2.0 },
    fold: { min: 0.35, max: 0.7, default: 0.5 },
    density: { min: 1.5, max: 3.5, default: 2.4 },
  },
};
