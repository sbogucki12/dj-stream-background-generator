// Radial Bloom — M2 engine test preset (light tier).
// Centered petals + travelling rings. All motion is phase-driven.

void main() {
  vec2 p = centeredUV();
  float r = length(p);
  float a = atan(p.y, p.x);

  // Integer petal count keeps the angular seam at a = ±PI invisible.
  float petals = floor(u_p_petals + 0.5);
  float twist = u_p_twist * r;

  float petal = osc01(a * petals / TAU + twist + u_phase.y);   // 16 s rotation
  float rings = osc01(r * u_p_ringFreq - u_phase.x);           //  8 s outward travel
  float breathe = osc01(u_phase.z);                            // 32 s swell

  float t = r * 0.55 + petal * 0.22 + rings * 0.28 + u_seed + u_phase.w;
  vec3 col = palette(t);

  float glow = exp(-r * mix(0.9, 1.6, breathe));
  col *= mix(0.25, 1.0, glow);
  col += pow(petal * rings, 3.0) * 0.45 * glow;

  // Slow monotonic drift: precision-safe even under mediump.
  col *= 0.92 + 0.08 * osc01(u_time * 0.01);

  gl_FragColor = vec4(col * u_intensity, 1.0);
}
