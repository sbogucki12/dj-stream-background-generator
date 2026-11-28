import type { ShaderPreset } from '../types';
import fragment from './frag.glsl?raw';

export const radialBloom: ShaderPreset = {
  id: 'radial-bloom',
  name: 'Radial Bloom',
  tier: 'light',
  fragment,
  params: {
    petals: { min: 5, max: 12, default: 8 },
    ringFreq: { min: 4, max: 10, default: 6 },
    twist: { min: -0.6, max: 0.6, default: 0.25 },
  },
};
