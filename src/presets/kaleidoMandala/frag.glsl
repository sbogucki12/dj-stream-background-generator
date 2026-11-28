// Kaleidoscope Mandala — medium tier.
// Polar mirror-fold into N integer segments, then three abs-fold + rotate
// iterations (fixed count, Mali-friendly). Perfectly centred: ideal for 9:16.
// Every rotation is TAU * phase, so phase wraps are exact full turns.

mat2 rot(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

void main() {
  vec2 uv = centeredUV();
  float r = length(uv);

  // Kaleidoscope fold. Integer segment count keeps the atan seam invisible.
  float segments = floor(u_p_segments + 0.5);
  float seg = TAU / segments;
  float a = atan(uv.y, uv.x) + TAU * u_phase.w;   // 64 s full rotation
  a = mod(a, seg);
  a = abs(a - 0.5 * seg);
  vec2 p = vec2(cos(a), sin(a)) * r * u_p_zoom;

  // Iterated folds grow the mandala's inner structure.
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    p = abs(p) - u_p_fold * (0.55 + 0.2 * osc(u_phase.y + fi * 0.25));
    p = rot(TAU * (u_phase.z + fi * 0.13 + u_seed)) * p;
  }

  float d = length(p);

  // Rings travelling outward: fract(x - phase) is seamless when phase wraps.
  float ring = abs(fract(d * u_p_density - u_phase.x) - 0.5);
  float line = smoothstep(0.22, 0.0, ring);

  vec3 col = palette(d * 0.35 + r * 0.25 + u_seed + u_phase.w);
  col *= 0.3 + 0.7 * line;
  col += line * line * 0.25;

  // Bright core + soft vignette keep the focus at screen centre.
  col += palette(u_phase.w + 0.5) * exp(-r * 3.5) * 0.45;
  col *= mix(1.0, 0.3, smoothstep(0.7, 1.9, r));

  gl_FragColor = vec4(col * u_intensity, 1.0);
}
