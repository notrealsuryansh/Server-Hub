# Rustle liquid-glass extraction

Source: [`gadgetcue/Rustle`](https://github.com/gadgetcue/Rustle), `main`, extracted from `src/shader.rs`.

The portable GPU stages are in [`rustle-liquid-glass.glsl`](./rustle-liquid-glass.glsl). Rustle's implementation is a framebuffer-based OpenGL effect, not a browser CSS effect:

- `glass_down` and `glass_up` build the blurred backdrop with a six-level dual-Kawase pyramid.
- `glass_show` clips the result to a rounded rectangle, refracts pixels near the rim, applies contrast/brightness, and adds the specular rim light.
- `u_liquid` enables the lens distortion; `u_bend` controls its strength; `u_rim` controls the edge light.
- Rustle's host code in `src/shader.rs` owns framebuffer allocation, texture ping-pong, shader compilation, and uniform upload.
- `src/preset.rs` defines per-surface `[blur, saturation, contrast]` settings through `GlassLook`.
- `src/theme.rs` supplies readable solid fallbacks when the glass pipeline is unavailable.
- `assets/themes/presets/apple.json` and `docked.json` provide the default surface values, including bars, menus, dialogs, toasts, and search.

For this React/Tauri app, the closest existing equivalents are `src/index.css` for CSS glass surfaces and `src/lib/tauriBridge.ts` for native macOS glass. The GLSL extract is intentionally standalone and does not change the frontend build until a WebGL host is added.

Rustle is GPL-3.0 licensed; preserve its license and attribution if this extracted code is incorporated into a distributed build.
