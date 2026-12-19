# TUI cleanup and release versioning

- [x] Preserve the prior serverhub-nexus checkout as a recoverable backup.
- [x] Replace the checkout with `notrealsuryansh/TUI` and audit cloud-AI remnants.
- [x] Add build-time GitHub release version resolution with offline fallback and tests.
- [x] Update documentation and add `REVIEW.md`.
- [x] Run install, typecheck, build, tests, and repository audits.
- [ ] Commit and push `main`; repository visibility change explicitly not requested.

## Review

- Backup: `D:\dev\serverhub-nexus-backup.git`.
- Removed `public/assets/aistudio/`, Gemini environment configuration, the metadata capability, and `@google/genai` dependency/lockfile entries.
- Verification passed: dependency installation, TypeScript lint, release-version tests (5/5), and Vite production build.
- No GitHub visibility change will be made.
