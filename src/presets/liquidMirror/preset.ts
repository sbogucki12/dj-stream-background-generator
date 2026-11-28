import type { ShaderPreset } from '../types';
import fragment from './frag.glsl?raw';

export const liquidMirror: ShaderPreset = {
  id: 'liquid-mirror',
  name: 'Liquid Mirror',
  tier: 'light',
  fragment,
  params: {
    zoom: { min: 1.2, max: 2.4, default: 1.8 },
    warp: { min: 0.25, max: 0.6, default: 0.4 },
    freq: { min: 2.0, max: 4.0, default: 3.0 },
  },
};
