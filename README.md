# ServerHub

ServerHub is a local-first universal server manager, MCP gateway, and host diagnostics workspace.

## Release versioning & updater manifest

- The frontend build (`vite.config.ts` + `scripts/release-version.mjs`) embeds `__APP_VERSION__` at build time. When `APP_VERSION` or `RELEASE_TAG` is set (as in CI), that exact version is used; otherwise it checks the latest public GitHub release for `notrealsuryansh/Server-Hub`, strips a leading `v`, and falls back to `package.json`.
- `scripts/sync-version.mjs` (`npm run version:sync`) keeps `package.json` synced to the full SemVer release version and keeps `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` synced to a WiX-safe numeric `MAJOR.MINOR.PATCH` version so Windows `.msi` installers never fail on prerelease tags like `1.0.0-build.12`.
- GitHub Actions (`.github/workflows/ci-cd.yml`) resolves release metadata once in `ci-verify`, syncs all desktop builds, collects installers and optional `.sig` signatures, generates `latest.json` (via `scripts/generate-updater-manifest.mjs`) and `SHA256SUMS.txt`, and publishes atomically to GitHub Releases.
- Tauri v2 updater (`tauri-plugin-updater` + `tauri-plugin-process`) is wired to `https://github.com/notrealsuryansh/Server-Hub/releases/latest/download/latest.json` with an in-app **Software Updates** card in **Settings → About**. Add `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PUBLIC_KEY` (and optional `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) as GitHub repository secrets to automatically enable signed `.sig` updater builds in CI; unsigned builds fall back cleanly to checking GitHub Releases without panicking.

## Cloud configuration

ServerHub does not require Google AI Studio, Gemini credentials, or other cloud-AI configuration. Local Ollama functionality remains available through the existing runtime detection and server integrations.
