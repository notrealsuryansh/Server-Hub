# TUI cleanup and release review

## Cleanup audit

- Removed Google AI Studio assets, Gemini credentials, the unused `@google/genai` dependency, and the Gemini metadata capability.
- Existing Ollama detection and local integrations were preserved.

## Release version behavior

`vite.config.ts` resolves the latest release from the public GitHub Releases API during a build, normalizes a leading `v`, and falls back to `package.json` when the request fails, returns a non-success response, or has no usable `tag_name`. The resolved value is injected into the frontend bundle and shown in About. Runtime code has no release-network dependency and no credentials are involved.

## Verification

The release resolver tests pass 5/5. `npm install --ignore-scripts`, `npm run lint`, and `npm run build` pass. The source audit found no remaining prohibited cloud-AI references outside explanatory documentation and vendored agent skill material. The build emits only existing bundle-size and Vite config deprecation warnings.

## Remaining limitations

Release discovery is intentionally build-time only. An offline build uses the checked-in package version until a later online build is run.
