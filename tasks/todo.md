# ServerHub cleanup, versioning, and release automation

## README visual refresh

- [x] Create a polished 3D README hero asset based on the current TUI visual language.
- [x] Rewrite the root README with product positioning, feature map, setup, screenshots, and development guidance.
- [x] Verify asset links, Markdown structure, and repository checks.

- [x] Preserve the prior serverhub-nexus checkout as a recoverable backup.
- [x] Replace the checkout with `notrealsuryansh/TUI` and audit cloud-AI remnants.
- [x] Add build-time GitHub release version resolution with offline fallback and tests.
- [x] Revert UI and package branding back to `ServerHub` (`serverhub`).
- [x] Regenerate cross-platform `package-lock.json` without `@google/genai`.
- [x] Add deterministic CI release metadata, WiX-safe `src-tauri` version sync (`scripts/sync-version.mjs`), and Tauri v2 `latest.json` updater manifest generation (`scripts/generate-updater-manifest.mjs`) with tests.
- [x] Wire release tests, version sync, optional signing secrets, and `latest.json` publishing into `.github/workflows/ci-cd.yml`.
- [x] Update `README.md`, `USER_MANUAL.md`, and `REVIEW.md`.
- [ ] Optional: configure `TAURI_SIGNING_PRIVATE_KEY` secret and `tauri-plugin-updater` pubkey to enable signed binary self-updates.
- [ ] Commit and push `main` to run the full cross-platform GitHub Actions release pipeline.

## Review

### README visual refresh

- Added a responsive SVG hero artwork at `docs/tui-dashboard-3d.svg`, styled around the existing dark Liquid Glass UI.
- Replaced the minimal README with product positioning, interface preview, feature map, setup, build, development, and release-versioning sections.
- Verification: `git diff --check`, SVG XML parse, README link target checks, `npm run lint`, and `npm run build` passed.

- Backup: `D:\dev\serverhub-nexus-backup.git`.
- Removed `public/assets/aistudio/`, Gemini environment configuration, metadata capability, and `@google/genai` from both `package.json` and `package-lock.json`.
- Verification passed: `npm run test:release-version` (13/13), `npm ci --dry-run`, `tsc --noEmit`, and production frontend build.
- No GitHub visibility change will be made.
