// Liquid Mirror — light tier.
// Sine domain-warped plasma, mirrored left/right so the composition is
// symmetric about the vertical centre line (TikTok 9:16 crop safe).
// All motion is phase-driven; adding TAU * phase keeps every wrap seamless.

void main() {
  vec2 uv = centeredUV();
  vec2 p = vec2(abs(uv.x), uv.y) * u_p_zoom;

  float a = TAU * u_phase.y;   // 16 s
  float b = TAU * u_phase.z;   // 32 s
  float c = TAU * u_phase.x;   //  8 s
  float s = TAU * u_seed;

  // Two cheap warp passes (no noise textures, no loops).
  vec2 q = p + u_p_warp * vec2(sin(p.y * 1.7 + a + s), cos(p.x * 1.3 - b));
  q += 0.6 * u_p_warp * vec2(sin(q.y * 2.9 - b), cos(q.x * 2.3 + a + s));

  float f = u_p_freq;
  float v = sin(q.x * f + a)
          + sin(q.y * f * 0.8 - b)
          + sin(length(q) * f * 1.3 - c);
  v /= 3.0;

  vec3 col = palette(0.5 * v + 0.15 * length(uv) + u_seed + u_phase.w);

  // Bright liquid ridges where the field crosses zero.
  float ridge = 1.0 - smoothstep(0.0, 0.12, abs(v));
  col += ridge * 0.35;

  // Centre-weighted vignette keeps the focus inside the vertical crop.
  float r = length(uv);
  col *= mix(1.0, 0.35, smoothstep(0.6, 1.9, r));

  gl_FragColor = vec4(col * u_intensity, 1.0);
}
