// Nebula Flow — medium tier.
// Domain-warped value-noise fbm, mirrored left/right for central symmetry.
// Motion loops exactly: noise is sampled along circles driven by u_phase
// (cos/sin of TAU * phase), so there is no drifting coordinate to lose
// precision over long sessions. ~28 hashes per pixel, no textures.

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm2(vec2 p) {
  return 0.6667 * vnoise(p) + 0.3333 * vnoise(p * 2.03 + vec2(1.7, 9.2));
}

float fbm3(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 3; i++) {
    v += amp * vnoise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    amp *= 0.5;
  }
  return v / 0.875;
}

void main() {
  vec2 uv = centeredUV();
  vec2 p = vec2(abs(uv.x), uv.y) * u_p_scale + vec2(u_seed * 7.0, u_seed * 3.0);

  // Looping flow: circular offsets, period 32 s and 64 s.
  vec2 o1 = u_p_flow * vec2(cos(TAU * u_phase.z), sin(TAU * u_phase.z));
  vec2 o2 = u_p_flow * vec2(sin(TAU * u_phase.w), cos(TAU * u_phase.w));

  vec2 q = vec2(fbm2(p + o1), fbm2(p + o2 + vec2(5.2, 1.3)));
  float v = fbm3(p + u_p_warp * q + 0.5 * o2);

  vec3 col = palette(v * 1.3 + 0.25 * q.x + u_seed + u_phase.w);
  col *= 0.25 + 1.1 * v * v;
  col += pow(v, 4.0) * 0.5;   // bright filaments

  float r = length(uv);
  col *= mix(1.0, 0.35, smoothstep(0.6, 1.9, r));

  gl_FragColor = vec4(col * u_intensity, 1.0);
}
