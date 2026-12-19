# TUI cleanup and release versioning

## README visual refresh

- [x] Create a polished 3D README hero asset based on the current TUI visual language.
- [x] Rewrite the root README with product positioning, feature map, setup, screenshots, and development guidance.
- [x] Verify asset links, Markdown structure, and repository checks.

- [x] Preserve the prior serverhub-nexus checkout as a recoverable backup.
- [x] Replace the checkout with `notrealsuryansh/TUI` and audit cloud-AI remnants.
- [x] Add build-time GitHub release version resolution with offline fallback and tests.
- [x] Update documentation and add `REVIEW.md`.
- [x] Run install, typecheck, build, tests, and repository audits.
- [ ] Commit and push `main`; repository visibility change explicitly not requested.

## Review

### README visual refresh

- Added a responsive SVG hero artwork at `docs/tui-dashboard-3d.svg`, styled around the existing dark Liquid Glass UI.
- Replaced the minimal README with product positioning, interface preview, feature map, setup, build, development, and release-versioning sections.
- Verification: `git diff --check`, SVG XML parse, README link target checks, `npm run lint`, and `npm run build` passed.

- Backup: `D:\dev\serverhub-nexus-backup.git`.
- Removed `public/assets/aistudio/`, Gemini environment configuration, the metadata capability, and `@google/genai` dependency/lockfile entries.
- Verification passed: dependency installation, TypeScript lint, release-version tests (5/5), and Vite production build.
- No GitHub visibility change will be made.
