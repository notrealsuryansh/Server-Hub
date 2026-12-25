# ServerHub Liquid Glass Kit

This folder is the handoff package for implementing the Rustle-inspired liquid-glass system throughout ServerHub.

## Contents

- [`IMPLEMENTATION_PROMPT.md`](./IMPLEMENTATION_PROMPT.md) — paste this into your coding agent.
- [`../docs/rustle-liquid-glass.glsl`](../docs/rustle-liquid-glass.glsl) — extracted dual-Kawase and liquid-lens GLSL stages.
- [`../docs/rustle-liquid-glass-extract.md`](../docs/rustle-liquid-glass-extract.md) — source mapping and integration notes.

## Existing integration points

The current app already has partial glass support:

- CSS tokens and surfaces: `src/index.css`
- Glass UI components: `src/components/ui/LiquidGlass.tsx`
- Native macOS glass bridge: `src/lib/tauriBridge.ts`
- Native Tauri plugin setup: `src-tauri/src/lib.rs`
- Glass preference: `settings.appearance.glassEffects`

The implementation agent should extend these foundations consistently instead of creating a second, unrelated design system.

## Intended behavior

1. Use native macOS glass when supported.
2. Use CSS `backdrop-filter` and specular/rim layers in the browser and on unsupported platforms.
3. Keep every glass surface readable with a solid fallback.
4. Respect the existing glass toggle, light/dark themes, reduced transparency, and reduced motion.
5. Apply the same material language to every relevant view, modal, menu, toolbar, card, table, input, and notification.

Rustle is GPL-3.0 licensed. Preserve attribution and license obligations if the extracted shader is shipped in a distributed build.

