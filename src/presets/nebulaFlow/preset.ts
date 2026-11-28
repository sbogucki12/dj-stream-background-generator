import type { ShaderPreset } from '../types';
import fragment from './frag.glsl?raw';

export const nebulaFlow: ShaderPreset = {
  id: 'nebula-flow',
  name: 'Nebula Flow',
  tier: 'medium',
  fragment,
  params: {
    scale: { min: 1.6, max: 2.8, default: 2.2 },
    flow: { min: 0.5, max: 1.1, default: 0.8 },
    warp: { min: 1.2, max: 2.4, default: 1.8 },
  },
};
