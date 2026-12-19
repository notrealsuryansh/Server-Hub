# ServerHub — Server Manager Issue Audit & Fix Report

**Date:** 2026-12-19
**Repo:** `D:\dev\tui` (ServerHub / TUI)
**Host:** Windows 10.0.26300, x64, Node v25.5.0 (`tsx`)
**Method:** Live MCP/REST probing (`http://127.0.0.1:3000/api/mcp`, isolated dev server on `:3105`) + source inspection + `npm run lint` + `npm run build` + `npm run test:release-version`

## Executive summary

The server manager worked for registration, start/stop, health checks, logs, HTTP requests, and file operations, but its **Windows telemetry layer was broken**: ports, per-process CPU/RAM, disk usage, network throughput, and load average either returned empty/zero or were misreported because the collectors called Unix-only tools (`ss`, `ps`, `df`, `/proc/*`) and swallowed the resulting errors.

All 7 issues below are **fixed and verified**. `npm run lint` is clean, `npm run build` succeeds, and release-version tests pass (5/5).

## Issue table

| # | Severity | Issue | Root cause | Status |
|---|---|---|---|---|
| 1 | **P1** | `list_ports` always returned `[]` on Windows | `listActivePorts()` called Linux-only `ss -tulnp` and returned `[]` on error | **Fixed** |
| 2 | **P1** | Managed server CPU% and RAM always `0` on Windows | `listOsProcesses()` called Linux-only `ps -eo ...`; empty result left telemetry at `0` | **Fixed** |
| 3 | P2 | Disk metrics always `0 / 0 / 0%` on Windows | `readDiskUsage()` called Unix `df -kP /` | **Fixed** |
| 4 | P2 | Network RX/TX always `0` on Windows | `readNetworkRate()` read `/proc/net/dev` | **Fixed** |
| 5 | P3 | Load average always `[0,0,0]` on Windows | `os.loadavg()` is a no-op on Windows | **Fixed** (reported as `null` / "not available") |
| 6 | P3 | Script runtime misclassified in workspace discovery | `inferRuntimeFromCommand()` matched `bundle` inside the CLI flag `--bundle` as Ruby | **Fixed** |
| 7 | P3 | ANSI escape codes leaked into captured logs | Log pipeline stored raw colored CLI output (`\u001b[36m`, `\u001b[0m`) | **Fixed** |

## Fixes by issue

### 1 + 2 — Windows telemetry collectors were Unix-only
**File:** `server/systemMetrics.ts`

- Added PowerShell helpers (`runPowerShell`, hidden window, timeouts) and platform branches gated on `process.platform === 'win32'`.
- `listActivePorts()` now uses `Get-NetTCPConnection -State Listen` + `Get-NetUDPEndpoint` joined to `Get-Process` for PID/name, serialized as NDJSON. Conflict detection and deduplication were factored into a shared `buildPortInfo()` so Linux and Windows behave identically.
- `listOsProcesses()` now uses `Win32_Process` (PID, PPID, name, working set, command line) joined to `Win32_PerfFormattedData_PerfProc_Process` (instant CPU%) and normalizes CPU% by core count. PID 0 (`System Idle Process`) is excluded because its perf counter is idle time, not usage.
- Windows probes are cached (`5s` processes, `4s` network, `60s` disk) so the 2-second metrics loop does not spawn PowerShell every tick. Cached process rows still get a fresh `managedServerId` mapping.
- Linux paths (`ss`, `ps`, `df`, `/proc`) are preserved unchanged.
- `killOsProcess()` already used `process.kill()` and works on Windows; protected PIDs remain blocked.
- `detectPythonVersion()` now also tries `py -3 --version` and `python --version` on Windows.

### 3 — Disk usage
**File:** `server/systemMetrics.ts`

- Windows branch uses `fs.statfsSync()` on the system drive (`SystemDrive`, e.g. `C:\`), computing used/total GB and percent without spawning a process.

### 4 — Network throughput
**File:** `server/systemMetrics.ts`

- Windows branch queries `Get-NetAdapterStatistics` (ReceivedBytes/SentBytes summed across adapters) and computes RX/TX KB/s via a shared `computeNetworkRate()` delta helper (same formula as the Linux `/proc/net/dev` path).

### 5 — Load average on Windows
**Files:** `server/systemMetrics.ts`, `src/shared/types.ts`, `src/pages/DashboardPage.tsx`, `src/pages/MetricsPage.tsx`

- `HostMetricsSnapshot.loadAvg` is now `[number, number, number] | null`.
- Windows returns `null`; Dashboard shows `${cpuCores} cores` and Metrics shows `Load avg: not available on Windows` instead of fake zeros.

### 6 — Runtime inference misclassification
**File:** `src/shared/configImport.ts`

- `inferRuntimeFromCommand()` now strips CLI flag tokens (`--bundle`, `--platform=node`, etc.) before matching runtime keywords.
- `npm run build:server esbuild server.ts --bundle --platform=node ...` is now classified as `node`, while `bundle exec rails server` / `ruby app.rb` still classify as `ruby`.

### 7 — ANSI escapes in logs
**File:** `server/processManager.ts`

- Added `ANSI_ESCAPE_RE` (CSI/OSC escape sequences) and strip escapes at capture time in `redactMessage()`, before secret redaction and regardless of whether secret redaction is enabled.

## Verification evidence

### Direct collector run on this Windows host (tsx)
- `listActivePorts()`: returned **101** entries (36 TCP + 65 UDP), including system listeners (`:445` → PID 4 `System`, `:135` → `svchost`) and the dev server on `:3105` → PID 22620 `node`.
- `listOsProcesses()`: **343** processes (PID 0 excluded), **342** with non-zero RAM, **9** with non-zero CPU (e.g. `audiodg.exe` 1.8%, `AppHelperCap.exe` 1.3%, `dwm.exe` 0.8%). Self process reported `isProtected: true`.
- `collectHostMetrics()`: CPU 21–29%, RAM 13.6 GB / 15.6 GB (87%), disk **231.2 GB / 231.8 GB (99.7%)**, network **0.4–0.5 KB/s RX / 0.2 KB/s TX**, `loadAvg: null`, Python **3.11.9**.
- `killOsProcess(1)` correctly refused (`Protected system or ServerHub controller process cannot be terminated.`).

### End-to-end isolated dev server (`SERVERHUB_PORT=3105`, temp data dir)
- `GET /api/metrics` → CPU 22.9%, RAM 13.8/15.6 GB (88.3%), disk **231.2 GB / 231.8 GB (99.7%)**, network (0–0.5 KB/s RX / 0.2 KB/s TX), `loadAvg: null`, Python 3.11.9.
- `GET /api/ports` → **103** listening sockets; `:3105` present with owning PID/process name.
- `GET /api/processes` → **346** processes, 345 with RAM, 18 with CPU% populated immediately on the first call (no warm-up needed).
- Temp server terminated and port 3105 verified closed afterwards.

### End-to-end managed-server lifecycle (isolated instance, port 3106/3107/3108, temp DB)
- Registered and started a real managed Node HTTP server with a colored log line and listening port 4123/4124.
- **Logs:** captured message was `HELLO_ANSI` with ANSI escape codes stripped (`containsEscape=False`).
- **Ports:** `:4123` appeared with the correct PID, process name `node`, and linked `conflictServerIds`, `hasConflict: false`.
- **Health:** `POST /api/servers/:id/health` → `healthy`, TCP 4123 accepting connections (1 ms).
- **Live telemetry:** RAM showed `50 MB` matching the real process at ~4 s after start; a CPU-bound test server reported `8.2–8.5%` (≈ 1 of 12 cores), matching the actual workload.
- **Discovery:** `/api/servers/discover?path=.` reported the `build:server` script as `runtime: "node"` (was `ruby`).
- **Stop/delete:** server stopped, managed port closed, config deleted, test server shut down cleanly.

### Compiled production sidecar (`npm run build:sidecar`, Bun `--compile`)
- Built `src-tauri/binaries/serverhub-backend-x86_64-pc-windows-msvc.exe` (83.1 MB) and ran it in `--mode sidecar` on port 3109 with a temp data directory.
- `/api/health` → `ok`, `mode: sidecar`.
- `/api/metrics` → CPU 11.3%, RAM 13.3 GB / 15.6 GB, disk 231.2 / 231.8 GB, `loadAvg: null`, Python 3.11.9.
- `/api/ports` → **117** sockets; own sidecar on `:3109` detected with PID and process name.
- `/api/processes` → **335** processes, 334 with RAM, 7 with CPU, PID 0 excluded.
- No stderr errors; stdout `ServerHub listening on http://127.0.0.1:3109 (1256ms)`.

### Checks
- `npm run lint` (`tsc --noEmit`) → clean.
- `npm run build` (Vite) → built successfully.
- `npm run test:release-version` → 5/5 pass.
- Runtime-inference cases → 11/11 pass.
- ANSI strip check → `'\x1b[36mINFO\x1b[0m server \x1b[1;32mready\x1b[0m'` → `"INFO server ready"`.

## Changed files

- `server/systemMetrics.ts` — Windows branches + caching for ports, processes, disk, network, Python detection; nullable load average.
- `server/processManager.ts` — ANSI escape stripping in log capture.
- `src/shared/configImport.ts` — flag-aware runtime inference.
- `src/shared/types.ts` — `loadAvg` nullable.
- `src/pages/DashboardPage.tsx`, `src/pages/MetricsPage.tsx` — handle `null` load average.

## Notes / operational follow-up

- The installed desktop sidecar binary (`serverhub-backend.exe`) is a build artifact and was not rebuilt as part of this source fix. Rebuild with `npm run build:sidecar` (or `npm run build:desktop`) and restart ServerHub to pick up the changes in the desktop app. Until then, the running app uses the previous compiled backend.
- Windows process sampling refreshes every 5 s, network every 4 s, and disk every 60 s by design to keep the 2-second metrics loop light; first `list_ports`/`list_processes` call can take ~1–2.5 s while PowerShell initializes.
- Intentional behavior preserved: working-directory boundaries (`resolveSafeWorkspacePath`) reject paths outside the workspace; protected system/controller PIDs cannot be killed.
