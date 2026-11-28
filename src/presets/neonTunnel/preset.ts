import type { ShaderPreset } from '../types';
import fragment from './frag.glsl?raw';

export const neonTunnel: ShaderPreset = {
  id: 'neon-tunnel',
  name: 'Neon Tunnel',
  tier: 'light',
  fragment,
  params: {
    depth: { min: 0.35, max: 0.6, default: 0.45 },
    rings: { min: 2.5, max: 4.5, default: 3.5 },
    ribs: { min: 6, max: 14, default: 10 },
    twist: { min: -0.25, max: 0.25, default: 0.1 },
  },
};
