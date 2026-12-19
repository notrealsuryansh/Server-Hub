# ServerHub cleanup, branding, and release automation review

## Branding & lockfile cleanup

- Reverted UI and package branding (`package.json`, `AppShell.tsx`, `SettingsPage.tsx`, `README.md`, `USER_MANUAL.md`) back to `ServerHub` (`serverhub`).
- Regenerated `package-lock.json` cleanly for `serverhub@1.0.0` without `@google/genai`, preserving all cross-platform optional native bindings (`@tauri-apps/cli-*`, `@rolldown/binding-*`, `@esbuild/*`, `@tailwindcss/oxide-*`, `lightningcss-*`, `@typescript/typescript-*`).
- Existing Ollama detection and local integrations remain intact.

## Release version sync & updater manifest

- `scripts/release-version.mjs` stays build-time only with zero default background fetches. It honors `APP_VERSION` / `RELEASE_TAG` env overrides in CI, otherwise resolves the latest public GitHub release for `notrealsuryansh/Server-Hub` and falls back to `package.json`.
- `scripts/sync-version.mjs` (`npm run version:sync`) updates `package.json` to the full SemVer release version and updates `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` (`[package]` only) to a WiX-safe numeric `MAJOR.MINOR.PATCH` version so Windows `.msi` builds never fail on prerelease tags like `1.0.0-build.12`.
- `scripts/generate-updater-manifest.mjs` generates a Tauri v2 compatible `latest.json` updater manifest (`windows-x86_64`, `darwin-aarch64`, `darwin-x86_64`, `linux-x86_64`) for `notrealsuryansh/Server-Hub`, embedding `.sig` signatures automatically when present.
- `src-tauri` wires `tauri-plugin-process` and guarded desktop-only `tauri-plugin-updater` initialization (skips cleanly when no `pubkey` is configured so unsigned builds never panic). Settings → About provides manual **Check for Updates**, **Download & Install** (signed Tauri builds), and GitHub Release link fallback (web/unsigned builds).
- `.github/workflows/ci-cd.yml` runs the unit test suite in `ci-verify`, exports deterministic release metadata (`release_tag`, `app_version`, `bundle_version`) to `build-desktop` and `publish-release`, dynamically writes `src-tauri/tauri.updater.json` via `scripts/configure-tauri-updater.mjs` when `TAURI_SIGNING_PRIVATE_KEY` + `TAURI_SIGNING_PUBLIC_KEY` (or `plugins.updater.pubkey`) are configured, and publishes `latest.json` alongside installers and `SHA256SUMS.txt`.

## Verification

- Release version, version sync, and updater manifest tests pass (via `npm run test:release-version`).
- `npm ci --dry-run`, `npm run lint` (`tsc --noEmit`), and `npm run build` / applet compile pass.
- Source audit confirms `@google/genai` is absent from both `package.json` and `package-lock.json`.

## Remaining limitations

- Signed in-app binary auto-updates activate automatically once `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PUBLIC_KEY` (plus optional `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) are added to GitHub repository secrets. Until then, CI publishes unsigned installers plus a valid `latest.json` manifest and the app falls back to manual GitHub Release checks.
- Rust crate compilation is verified on GitHub Actions runners (no `cargo` toolchain in this container).
