# ServerHub — User Manual

ServerHub is a local-first server, process, telemetry, Git, API, terminal, and MCP workspace manager available as:
- A **Web + Express + SQLite** application (`http://localhost:3000`)
- A **Docker** container (`Dockerfile` + `docker-compose.yml`)
- A **Universal Desktop App** via **Tauri v2** (Windows, macOS Intel & Apple Silicon with native Liquid Glass, and Linux)

---

## 1. Quick Start (Local Development & Node.js)

### Prerequisites
- **Node.js 22+** (required for built-in `node:sqlite`)
- **npm 10+**
- Optional for desktop/sidecar builds: **Bun** + **Rust (`rustup`)**

### Run Locally
```bash
npm ci
npm run dev
```
Open `http://127.0.0.1:3000` in your browser. Web/dev startup binds to `127.0.0.1` by default, and the Tauri desktop sidecar is always locked to `127.0.0.1`.

To explicitly opt in to LAN access in web mode on a trusted network:
```bash
SERVERHUB_HOST=0.0.0.0 npm run dev
# or production:
NODE_ENV=production SERVERHUB_HOST=0.0.0.0 node server.mjs
```

### Typecheck & Production Build
```bash
npm run lint          # TypeScript check (tsc --noEmit)
npm run build         # Builds React frontend -> dist/
npm run build:server  # Bundles production backend -> server.mjs
NODE_ENV=production node server.mjs
```

---

## 2. Docker Deployment Guide

### Option A: Docker Compose (Recommended)
```bash
docker compose up -d --build
```
- **App URL:** `http://127.0.0.1:3000` (published on host loopback `127.0.0.1:3000:3000` by default; `SERVERHUB_HOST=0.0.0.0` runs inside the container so port forwarding and health checks work).
- **Explicit LAN Opt-In (trusted networks only):** `SERVERHUB_PUBLISH_HOST=0.0.0.0 docker compose up -d`
- **Database Persistence:** Stored in named volume `serverhub_data` (`/app/data/serverhub.db`).
- **Workspace Mount:** Your project directory is mounted to `/workspace` inside the container.
- **Stop:**
  ```bash
  docker compose down
  ```
  *(Use `docker compose down -v` only if you want to wipe the SQLite database volume.)*

### Option B: Plain Docker CLI
```bash
# 1. Build the production image
docker build -t serverhub:latest .

# 2. Run with persistent SQLite storage
docker run -d \
  --name serverhub \
  -p 127.0.0.1:3000:3000 \
  -v serverhub_data:/app/data \
  -v "$(pwd)":/workspace \
  --restart unless-stopped \
  serverhub:latest
```

### Verify Running Container
```bash
docker ps
curl -fsS http://127.0.0.1:3000/api/health
curl -fsS http://127.0.0.1:3000/api/metrics
docker logs -f serverhub
```

### Container Environment Variables
| Variable | Default | Description |
| --- | --- | --- |
| `NODE_ENV` | `production` | Enables serving static frontend from `dist/` |
| `PORT` / `SERVERHUB_PORT` | `3000` | HTTP server port |
| `SERVERHUB_HOST` | `127.0.0.1` (web/dev/sidecar), `0.0.0.0` (Docker container) | Bind address inside process (ignored in Tauri sidecar mode, which stays `127.0.0.1`). Set `0.0.0.0` explicitly to enable LAN access in web mode. |
| `SERVERHUB_PUBLISH_HOST` | `127.0.0.1` (Compose only) | Host interface Docker Compose publishes port `3000` on. Set `0.0.0.0` explicitly for LAN access. |
| `SERVERHUB_DATA_DIR` | `/app/data` | SQLite database directory |
| `SERVERHUB_WORKSPACE_ROOT` | `/workspace` | Root folder for Files, Git, and Server defaults |
| `OLLAMA_HOST` | `http://127.0.0.1:11434` | Optional local AI log/diff diagnostics host |

---

## 3. Universal Desktop Build (`build.ps1` & CI/CD)

### Build with `build.ps1` (Windows PowerShell / macOS & Linux `pwsh`)
```powershell
# Auto-detect current OS & build full Tauri v2 desktop app + embedded sidecar
.\build.ps1

# Clean build for Windows x64
.\build.ps1 -Target windows -Clean

# macOS Apple Silicon DMG (includes native macOS Liquid Glass via tauri-plugin-liquid-glass)
.\build.ps1 -Target macos-arm64 -Bundles dmg

# Web frontend only
.\build.ps1 -Target web-only
```

### GitHub Actions CI/CD (`.github/workflows/ci-cd.yml`)
On every push/PR to `main`/`master` or release tag `v*`:
1. **`ci-verify`**: Runs `npm ci`, `npm run lint`, `npm run test:release-version`, resolves deterministic release metadata via `scripts/sync-version.mjs`, builds the frontend, compiles the standalone sidecar binary, and smoke-tests `/api/health`, `/api/metrics`, `/api/servers`, `/api/docker/status`, and `/api/alerts`.
2. **`docker-verify`**: Builds `Dockerfile`, starts the container, and tests the web app + API endpoints.
3. **`build-desktop`**: Syncs `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml` versions (using WiX-safe numeric `MAJOR.MINOR.PATCH` for MSI/Cargo), passes optional `TAURI_SIGNING_PRIVATE_KEY` secrets, and builds universal Tauri v2 installers for Windows x64, macOS Apple Silicon, macOS Intel, and Linux x64.
4. **`publish-release`**: Publishes all installers, `SHA256SUMS.txt`, and a Tauri v2 `latest.json` updater manifest (via `scripts/generate-updater-manifest.mjs`) atomically to GitHub Releases.

---

## 4. Appearance, Themes & Liquid Glass

Open **Settings → Appearance** to customize:
- **Themes:** `True Black` (OLED `#000000`), `Dark`, `Light`, or `System` (auto-follows OS).
- **Liquid Glass:** Enables clean, untinted crystal translucency (`backdrop-filter` + specular rim highlights). On macOS 26+ desktop builds, `tauri-plugin-liquid-glass` activates native `Clear` `NSGlassEffectView` refraction automatically.
- **Accent Color:** 8 high-contrast swatches.
- **Density & Typography:** `Compact`, `Comfortable`, or `Spacious` rows, `13px–15px` UI font, monospace font (`JetBrains Mono`, `IBM Plex Mono`, `Fira Code`), and `80%–130%` workspace zoom.

---

## 5. Feature Walkthrough

| Section | What You Can Do |
| --- | --- |
| **Dashboard** | View live Host CPU, Memory, Disk/Uptime, active server counts, interactive resource chart (zoom/pan/hover), recent activity, and live log tail. |
| **Servers** | Add local processes, import `package.json`/JSON configs, start/stop/restart/SIGKILL, enable auto-restart, and run HTTP/TCP health checks. |
| **Groups** | Organize servers into stacks with dependency-ordered Start/Stop/Restart All. |
| **Logs** | Stream real-time ANSI colorized `stdout`/`stderr` logs, filter by server/level/search, redact secret env values, and export `.txt`/`.json`/`.csv`. |
| **Metrics** | Track multi-window host & per-process resource charts. |
| **Processes & Ports** | Inspect OS processes and bound TCP/UDP listening ports, detect conflicts, and terminate orphaned PIDs. |
| **Files & Git Manager** | Browse/edit workspace files, inspect diffs, stage/commit/branch/fetch/tag/worktree repositories. |
| **Server Doctor** | Automated diagnostics for port conflicts, missing runtimes, environment keys, process health, and Git status. |
| **API Client** | Send HTTP requests with headers/body/collections and inspect formatted responses. |
| **Terminal** | Multi-tab workspace terminal session. |
| **Remote Servers** | Register remote hosts and run TCP latency/reachability probes. |
| **Environments** | Manage global or per-server environment variables, import `.env` files, and mask secrets in logs. |
| **Alerts & MCP Server** | Configure threshold/crash alerts, inspect webhook events, and expose ServerHub tools via built-in MCP JSON-RPC. |

---

## 6. Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl + K` / `Cmd + K` | Open Spotlight Command Palette (navigate, run server actions, toggle theme/glass) |
| `Ctrl + B` / `Cmd + B` | Collapse / expand sidebar |
| `Ctrl + ,` / `Cmd + ,` | Open Settings |
| `Ctrl + =` / `Ctrl + -` / `Ctrl + 0` | Zoom In / Zoom Out / Reset Workspace Zoom (`100%`) |

---

## 7. Troubleshooting

- **Port `3000` already in use:** Set `PORT=3005` (or update `"3005:3000"` in `docker-compose.yml`).
- **`sqlite` error when starting locally:** Ensure Node.js `v22.5+` is active (`node -v`).
- **Docker build fails on corporate network or cached layer:** Run `docker build --no-cache -t serverhub:latest .`.
- **Database reset:** Stop the app/container and remove `/app/data/serverhub.db` (or `data/serverhub.db` locally).

## 8. Release Versions & Cloud Configuration

ServerHub embeds its release version at build time. In CI, `APP_VERSION` guarantees the frontend, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` (numeric `MAJOR.MINOR.PATCH` for WiX MSI compatibility), and the GitHub Release stay aligned. Outside CI, Vite checks the latest public GitHub release for `notrealsuryansh/Server-Hub`, strips a leading `v`, and falls back to `package.json` when offline. ServerHub does not require cloud-AI credentials; Ollama remains a local runtime integration.

Signed Tauri binary auto-updates are pre-wired in **Settings → About → Software Updates**. Add `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PUBLIC_KEY` (and optional `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) to GitHub repository secrets so CI automatically signs installers, injects the public key, and emits `latest.json` with `.sig` signatures. Unsigned builds safely fall back to checking GitHub Releases.
