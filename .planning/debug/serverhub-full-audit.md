# GSD Debug Session: serverhub-full-audit

- **Skills Installed**: `gsd-debug`, `gsd-health`, `gsd-forensics`, `gsd-code-review`, `gsd-audit-fix` from `open-gsd/gsd-core` (`f42dd5f1c71c83bc920c39b214c6d7dc23dfb1a4`)
- **Methodology**: Scientific root-cause analysis (static pattern scan + route/SSE contract matrix + live runtime probe)
- **Status**: Resolved & Verified

## Verified Root Causes & Fixes

1. **Express 4 unhandled async route rejections (`server.ts`)**
   - **Hypothesis**: Because `express` is `^4.21.2`, uncaught exceptions in `async` route handlers bypass Express error middleware and hang requests.
   - **Evidence**: 14 `async` handlers lacked `try/catch` (including `/api/servers/:id` DELETE/stop/restart/health, `/api/groups/:id/action`, `/api/remotes`, `/api/mcp`, `/api/mcp/messages`, `/api/runtime/architecture`).
   - **Fix**: Wrapped async handlers in `try/catch`, isolated per-server errors inside `POST /api/groups/:id/action`, and guarded SSE `res.write` against closed streams (`writableEnded || destroyed`) in `/api/mcp/sse` and `/api/mcp/messages`.

2. **Cross-platform shell hardcoding (`server/terminalService.ts`, `server/gitService.ts`)**
   - **Hypothesis**: Hardcoded `/bin/bash` throws `ENOENT` on Windows Tauri desktop builds.
   - **Evidence**: Direct `spawn('/bin/bash', ...)` calls found in `terminalService.ts:19` and `gitService.ts:412`.
   - **Fix**: Resolved shell cross-platform (`cmd.exe` on `win32`, `/bin/bash` on POSIX) and added a `proc.on('error')` listener in `TerminalService`.

3. **Stdout/stderr line fragmentation & unhandled git lookup promise (`server/processManager.ts`)**
   - **Hypothesis**: Raw chunk splitting on `\r?\n` drops/corrupts JSON or multi-chunk log lines; `getRepoHeadQuick(...).then(...)` lacked `.catch()`.
   - **Evidence**: `handleChunk` split each incoming `Buffer` directly without buffering the trailing partial line.
   - **Fix**: Added per-stream `stdoutRemainder` / `stderrRemainder` buffers flushed on `error`/`exit`, and attached `.catch()` to `getRepoHeadQuick`.

4. **Unsubscribed live SSE `mcp_log` stream (`src/pages/McpPage.tsx`)**
   - **Hypothesis**: External AI client MCP invocations were not updating the Audit Log tab live.
   - **Evidence**: Contract scan reported `SSE_UNSUBSCRIBED: ['mcp_log']` (`server/mcpServer.ts` emits `mcp_log` in 4 places, zero frontend listeners).
   - **Fix**: Subscribed `McpPage.tsx` to `mcp_log` over `/api/stream` with deduplication and cleanup on unmount.

## Clean Checks Confirmed
- `npm run test:release-version`: 13/13 passed
- `npm ci --dry-run`: clean
- `@google/genai`: absent from both `package.json` and `package-lock.json`
- Express duplicate routes: 0
- `metadata.json` / `index.html` branding: synced to `ServerHub`
- `shell: true` / `eval()` / empty catches: 0 across backend and frontend
