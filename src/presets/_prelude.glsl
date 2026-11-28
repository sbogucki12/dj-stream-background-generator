// ---- dj_stream_background prelude (injected after the precision block) ----

uniform float u_time;        // preset-local seconds, starts at 0.0 on activation
uniform vec4  u_phase;       // fract(t / {8, 16, 32, 64} s), computed in float64 on CPU
uniform float u_seed;        // per-activation random in [0, 1)
uniform vec2  u_resolution;  // render-target size in pixels
uniform vec3  u_palette[4];  // cosine palette a, b, c, d (c is integer-valued: 1-periodic)
uniform float u_intensity;   // global energy multiplier

varying vec2 v_uv;

#define PI  3.14159265359
#define TAU 6.28318530718

// Cosine palette (Inigo Quilez). Because u_palette[2] is integer-valued,
// palette(t) == palette(t + 1.0): adding any u_phase component is seamless.
vec3 palette(float t) {
  return u_palette[0] + u_palette[1] * cos(TAU * (u_palette[2] * t + u_palette[3]));
}

// Aspect-correct coordinates, origin at screen centre, short axis spans [-1, 1].
vec2 centeredUV() {
  return (gl_FragCoord.xy - 0.5 * u_resolution) / (0.5 * min(u_resolution.x, u_resolution.y));
}

// Oscillator helpers on a phase in [0, 1): seamless when the phase wraps.
float osc(float phase)  { return sin(TAU * phase); }
float osc01(float phase) { return 0.5 + 0.5 * sin(TAU * phase); }

// Small-range hash, safe under mediump for inputs roughly in [-100, 100].
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
