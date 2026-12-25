# Liquid Glass implementation prompt

Copy everything below into the coding agent that will implement the design.

---

You are implementing a complete, production-quality liquid-glass design system in the ServerHub React 19 + Tailwind v4 + Tauri v2 application.

Read these files first:

- `.liquid/README.md`
- `docs/rustle-liquid-glass-extract.md`
- `docs/rustle-liquid-glass.glsl`
- `src/index.css`
- `src/components/ui/LiquidGlass.tsx`
- `src/components/ui/Primitives.tsx`
- `src/components/ui/DialogAndMenu.tsx`
- `src/components/ui/Toast.tsx`
- `src/components/shell/AppShell.tsx`
- `src/components/shell/CommandPalette.tsx`
- `src/components/shell/SplitWorkbench.tsx`
- `src/lib/tauriBridge.ts`
- `src-tauri/src/lib.rs`
- `src/pages/SettingsPage.tsx`

## Goal

Make liquid glass the coherent material system across the entire product, not just the dashboard shell. Preserve all existing behavior and interactions while improving visual consistency.

## Implementation requirements

### 1. Establish one material system

- Keep the existing CSS custom properties as the source of truth for color, opacity, border, highlight, shadow, and sheen values.
- Add clear semantic surface classes for: canvas, sidebar, top bar, dock, panel, modal, popover, menu, card, pill, input, table row, button, select, toast, and active/selected states.
- Avoid one-off glass values in JSX. Components should use semantic classes or shared primitives.
- Preserve true-black, dark, and light themes.
- Add explicit fallback behavior for `data-glass="false"`, unsupported browsers, and reduced-transparency settings.

### 2. Apply it everywhere in the UI

Audit every file under `src/`, including all pages and shared components. Apply the material consistently to:

- app shell, sidebar, top navigation, route switcher, search, and floating server controls;
- dashboards, server cards, partition panels, Docker panels, tables, logs, terminal, API views, and Git views;
- settings, forms, selects, toggles, sliders, checkboxes, tabs, segmented controls, and command palette;
- dialogs, menus, popovers, confirmation surfaces, toasts, empty states, loading states, and error states;
- hover, focus-visible, active, selected, disabled, pressed, and keyboard-navigation states.

Do not put a heavy blur on every nested child. Use one backdrop-filter pass per top-level glass shell where possible, then use translucent fills, highlights, and borders for children. This avoids GPU overdraw and muddy nested glass.

### 3. Match the Rustle material behavior

Use the extracted GLSL as the reference for the visual model:

- blurred backdrop;
- rounded-rectangle clipping;
- edge refraction/bending;
- subtle red/blue channel separation near the rim;
- top/bottom specular rim light;
- contrast and brightness adjustment;
- readable opacity and solid fallback.

Do not add a WebGL renderer unless it integrates cleanly with the existing app and is justified by measurable visual value. CSS fallback must remain complete. If a GPU shader is added, isolate it behind a small adapter and never make the app depend on it to remain usable.

### 4. Native Tauri behavior

- Keep `tauri-plugin-liquid-glass` as the native macOS path.
- Make native glass synchronization respond to theme and glass settings changes.
- Never assume native support on Windows, Linux, or browser runtime.
- Ensure the CSS material does not become unreadable when the native layer is active.
- Keep diagnostics useful and preserve the existing web fallback.

### 5. Accessibility and performance

- Maintain visible `:focus-visible` states with sufficient contrast.
- Respect `prefers-reduced-transparency` and `prefers-reduced-motion`.
- Keep text contrast readable over every material.
- Do not use blur on large scrolling content when a smaller shell can provide the effect.
- Avoid animation loops and expensive filters on every row.
- Keep interactions, labels, keyboard behavior, and screen-reader semantics unchanged.

### 6. Required verification

Before finishing:

- run `npm run lint`;
- run `npm run build`;
- run `git diff --check`;
- search for all glass-related classes and verify there are no stale or contradictory definitions;
- verify light, dark, and true-black themes;
- verify glass enabled and disabled;
- verify browser runtime and Tauri runtime fallback;
- verify reduced motion and reduced transparency;
- inspect every route and modal for unreadable text, clipping, excessive blur, or nested muddy surfaces.

Do not claim completion until the checks pass. Summarize changed files, behavior, and any platform limitations.

## Acceptance criteria

- One consistent liquid-glass language is visible across every major screen and shared UI primitive.
- Glass can be disabled globally without broken contrast or layout.
- Native macOS glass is an enhancement, not a hard dependency.
- No existing feature or interaction regresses.
- TypeScript build and production build pass.
- The implementation is simple enough that future components can adopt it using shared classes/primitives rather than copying CSS.

---
