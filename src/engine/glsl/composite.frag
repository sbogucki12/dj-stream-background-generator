// Composite: blends two preset render targets, upscales to the canvas,
// applies a global fade and dithers to hide 8-bit banding on the TV.

uniform sampler2D u_texA;
uniform sampler2D u_texB;
uniform float u_mix;   // 0 = A only, 1 = B only (already eased on CPU)
uniform float u_fade;  // 0 = black, 1 = full (boot / context-restore fade-in)

varying vec2 v_uv;

// Interleaved gradient noise (Jimenez 2014): cheap, stable, mediump-tolerant.
float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

void main() {
  vec3 a = texture2D(u_texA, v_uv).rgb;
  vec3 b = texture2D(u_texB, v_uv).rgb;
  vec3 c = mix(a, b, u_mix) * u_fade;
  c += (ign(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
