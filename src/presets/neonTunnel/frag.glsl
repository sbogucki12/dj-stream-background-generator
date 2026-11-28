// Neon Tunnel — light tier.
// Polar tunnel (depth = k / r): checkered walls rushing toward the viewer,
// edged with neon rings and ribs. The vanishing point stays at screen centre,
// so the 9:16 crop always looks straight down the tunnel.
// Every scroll term is an integer multiple of a phase -> seamless wraps.

void main() {
  vec2 uv = centeredUV();
  float r = length(uv);
  float a = atan(uv.y, uv.x);

  // Clamp r so depth stays bounded (mediump-safe); fog hides the centre anyway.
  float depth = u_p_depth / max(r, 0.06);

  // Ring coordinate (scrolls outward) and rib coordinate (rotates, twists).
  // Integer rib count -> no seam at a = ±PI.
  float z = depth * u_p_rings - 2.0 * u_phase.x;
  float ribs = floor(u_p_ribs + 0.5);
  float ang = a / TAU * ribs + depth * u_p_twist + u_phase.y;

  // Checkered wall panels.
  float tile = 0.5 + 0.5 * sin(TAU * z) * sin(TAU * ang);

  // Distance to the nearest ring / rib edge, in [0, 0.5]; bounded glow w/(d+w).
  float dr = 0.5 - abs(fract(z) - 0.5);
  float da = 0.5 - abs(fract(ang) - 0.5);
  float w = 0.04;
  float glow = w / (dr + w) + 0.7 * w / (da + w);

  // Fog: the far end (screen centre) dissolves into a soft core.
  float fog = smoothstep(0.08, 0.6, r);

  vec3 wall = palette(0.12 * depth + u_seed + u_phase.w);
  vec3 neon = palette(0.12 * depth + u_seed + u_phase.w + 0.5);
  vec3 col = wall * (0.18 + 0.4 * tile) + neon * glow * 0.6;
  col *= fog;
  col += palette(u_phase.w + 0.25) * (1.0 - fog) * 0.45;

  // Outer rim darkens slightly to frame the tunnel.
  col *= mix(1.0, 0.6, smoothstep(1.1, 2.0, r));

  gl_FragColor = vec4(col * u_intensity, 1.0);
}
