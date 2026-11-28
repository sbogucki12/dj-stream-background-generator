export type QualityTier = 'light' | 'medium' | 'heavy';

export const TIER_RANK: Readonly<Record<QualityTier, number>> = {
  light: 0,
  medium: 1,
  heavy: 2,
};

export interface ParamSpec {
  readonly min: number;
  readonly max: number;
  readonly default: number;
}

/**
 * A procedural visual. Pure data + GLSL ES 1.00 source; the engine injects the
 * precision block, shared uniforms (see presets/_prelude.glsl) and one
 * `uniform float u_p_<key>;` per entry in `params`.
 *
 * Authoring rules (docs/architecture.md §2):
 *  - All periodic motion uses `u_phase` (seamless, precision-safe), never sin(u_time * k).
 *  - `u_time` (starts at 0 on activation) is only for slow monotonic drift.
 *  - Variety comes from `u_seed`, params and `palette()`.
 *  - Compose around `centeredUV()` origin so the 9:16 crop keeps the focal point.
 */
export interface ShaderPreset {
  readonly id: string;
  readonly name: string;
  readonly fragment: string;
  readonly tier: QualityTier;
  readonly params: Readonly<Record<string, ParamSpec>>;
  readonly timeScale?: number;
  readonly minHoldSeconds?: number;
}
