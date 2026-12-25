// Extracted from gadgetcue/Rustle/src/shader.rs (Liquid Glass pipeline).
// This file contains the portable GLSL stages; Rustle's host-side OpenGL
// framebuffer setup, texture ping-pong, and uniform upload remain in shader.rs.

// Full-screen triangle.
// OUT vec2 v_uv;
// void main() {
//   vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
//   v_uv = p;
//   gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
// }

precision highp float;
in vec2 v_uv;
out vec4 frag_color;
uniform sampler2D u_tex;
uniform vec4 u_src;
uniform vec2 u_step;

vec4 sample_clamped(vec2 uv) {
  return texture(u_tex, clamp(uv, u_src.xy, u_src.zw));
}

// Dual-Kawase down pass.
void glass_down() {
  vec2 uv = mix(u_src.xy, u_src.zw, v_uv);
  vec4 c = sample_clamped(uv) * 4.0;
  c += sample_clamped(uv - u_step) + sample_clamped(uv + u_step);
  c += sample_clamped(uv + vec2(u_step.x, -u_step.y));
  c += sample_clamped(uv - vec2(u_step.x, -u_step.y));
  frag_color = c / 8.0;
}

// Dual-Kawase up pass.
void glass_up() {
  vec2 uv = mix(u_src.xy, u_src.zw, v_uv);
  vec4 c = sample_clamped(uv + vec2(-u_step.x * 2.0, 0.0));
  c += sample_clamped(uv + vec2(-u_step.x, u_step.y)) * 2.0;
  c += sample_clamped(uv + vec2(0.0, u_step.y * 2.0));
  c += sample_clamped(uv + vec2(u_step.x, u_step.y)) * 2.0;
  c += sample_clamped(uv + vec2(u_step.x * 2.0, 0.0));
  c += sample_clamped(uv + vec2(u_step.x, -u_step.y)) * 2.0;
  c += sample_clamped(uv + vec2(0.0, -u_step.y * 2.0));
  c += sample_clamped(uv + vec2(-u_step.x, -u_step.y)) * 2.0;
  frag_color = c / 12.0;
}

// Liquid-glass display pass. The host must set u_size, u_radius, u_opacity,
// u_contrast, u_fade, u_bright, u_liquid, u_bend, u_rim, and u_ppp.
uniform vec2 u_size;
uniform float u_radius;
uniform float u_opacity;
uniform float u_contrast;
uniform float u_fade;
uniform float u_bright;
uniform float u_liquid;
uniform float u_bend;
uniform float u_rim;
uniform float u_ppp;

float along(float a, float b, float va, float vb, float v) {
  return mix(va, vb, clamp((v - a) / (b - a), 0.0, 1.0));
}

float rim_depth(float z) {
  if (z > 18.0) return 0.0;
  if (z > 12.0) return along(12.0, 18.0, 0.02, 0.0, z);
  if (z > 9.5) return along(9.5, 12.0, 0.035, 0.02, z);
  if (z > 7.5) return along(7.5, 9.5, 0.048, 0.035, z);
  if (z > 5.5) return along(5.5, 7.5, 0.085, 0.048, z);
  if (z > 3.5) return along(3.5, 5.5, 0.12, 0.085, z);
  if (z > 2.5) return along(2.5, 3.5, 0.32, 0.12, z);
  if (z > 1.5) return along(1.5, 2.5, 0.47, 0.32, z);
  return along(0.5, 1.5, 0.65, 0.47, z);
}

float rim_turn(float angle) {
  if (angle > 60.0) return along(60.0, 90.0, 0.16, 0.0, angle);
  if (angle > 30.0) return along(30.0, 60.0, 0.40, 0.16, angle);
  return along(0.0, 30.0, 1.0, 0.40, angle);
}

void glass_show() {
  vec2 p = (v_uv - 0.5) * u_size;
  vec2 q = abs(p) - u_size * 0.5 + u_radius;
  float distance_to_edge = length(max(q, vec2(0.0)))
    + min(max(q.x, q.y), 0.0) - u_radius;

  vec2 corner = max(q, vec2(0.0));
  float corner_length = length(corner);
  vec2 normal = corner_length > 0.0
    ? corner / corner_length
    : (q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
  normal *= vec2(p.x < 0.0 ? -1.0 : 1.0, p.y < 0.0 ? -1.0 : 1.0);

  float depth = max(-distance_to_edge, 0.0);
  vec2 bend = vec2(0.0);
  if (u_liquid > 0.5) {
    float side = min(u_size.x, u_size.y);
    float bezel = clamp(0.25 * side, 4.0 * u_ppp, 20.0 * u_ppp);
    float pull_px = min(0.8 * side, 60.0 * u_ppp) * (0.4 + u_bend);
    float edge = 1.0 - clamp(depth / bezel, 0.001, 1.0);
    float slope = 2.5 * edge * edge * edge
      / pow(max(1.0 - edge * edge * edge * edge, 1e-5), 0.75);
    float angle = atan(slope);
    float pull = tan(angle - asin(sin(angle) / 1.5)) / 1.118;
    bend = -normal * pull_px * pull / u_size;
  }

  vec3 color = sample_clamped(mix(u_src.xy, u_src.zw, v_uv + bend)).rgb;
  if (dot(bend, bend) > 0.0) {
    color.r = sample_clamped(mix(u_src.xy, u_src.zw, v_uv + bend * 1.1)).r;
    color.b = sample_clamped(mix(u_src.xy, u_src.zw, v_uv + bend * 0.9)).b;
  }

  color = clamp((color - 0.5) * u_contrast + 0.5, 0.0, 1.0);
  color = min(color * u_bright, vec3(1.0));
  if (u_rim > 0.0) {
    float turn = degrees(corner_length > 0.0
      ? atan(corner.x, corner.y)
      : (q.x > q.y ? 1.5707963 : 0.0));
    float light = u_rim * rim_depth(depth / u_ppp * 3.42) * rim_turn(turn);
    color = mix(color, vec3(1.0), clamp(light, 0.0, 1.0));
  }

  float alpha = clamp(0.5 - distance_to_edge, 0.0, 1.0) * u_opacity;
  if (u_fade > 0.0) {
    alpha *= clamp(v_uv.y * u_size.y / u_fade, 0.0, 1.0);
  }
  frag_color = vec4(color * alpha, alpha);
}

