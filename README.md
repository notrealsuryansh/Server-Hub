<div align="center">

# ServerHub

**Local-first universal server manager, MCP gateway, and host diagnostics desktop workspace.**

Manage runtimes, server groups, isolated Redis / Database / Qdrant partitions, live logs, API requests, Git workflows, Docker containers, and 42 MCP tools — all inside a single True Black liquid-glass interface.

<p>
  <a href="https://github.com/notrealsuryansh/Server-Hub/actions/workflows/ci-cd.yml"><img src="https://img.shields.io/github/actions/workflow/status/notrealsuryansh/Server-Hub/ci-cd.yml?style=for-the-badge&label=CI%2FCD&color=FF2D55" alt="CI/CD Status" /></a>
  <a href="https://github.com/notrealsuryansh/Server-Hub/releases/latest"><img src="https://img.shields.io/github/v/release/notrealsuryansh/Server-Hub?include_prereleases&style=for-the-badge&color=0c0c0e&label=Release" alt="Latest Release" /></a>
  <img src="https://img.shields.io/badge/Tauri-v2-24C8D8?style=for-the-badge&logo=tauri&logoColor=white" alt="Tauri v2" />
  <img src="https://img.shields.io/badge/React-19-38BDF8?style=for-the-badge&logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-Strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/MCP-42%20Tools-30D158?style=for-the-badge" alt="42 MCP Tools" />
  <img src="https://img.shields.io/badge/Docker-Ready-2496ED?style=for-the-badge&logo=docker&logoColor=white" alt="Docker Ready" />
</p>

<p>
  <a href="#3d-product-tour">3D Tour</a> ·
  <a href="#features">Features</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#ui--core-components">Components</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#auto-update--cicd">Auto-Update & CI/CD</a> ·
  <a href="./USER_MANUAL.md">User Manual</a>
</p>

<br />

<img src="./docs/screenshots/dashboard-3d.jpg" alt="ServerHub 3D Dashboard Showcase — Live CPU & Memory telemetry, managed servers, and liquid-glass shell" width="100%" />

<sub>*3D concept renders showcasing ServerHub's True Black liquid-glass design system.*</sub>

</div>

---

## 3D Product Tour

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/groups-partitions-3d.jpg" alt="ServerHub Server Groups and Isolated Redis, PostgreSQL, and Qdrant Partitions in 3D" width="100%" />
      <br />
      <strong>Groups & Isolated Partitions</strong>
      <br />
      <sub>Orchestrate multi-service stacks together while keeping Redis, Database, and Qdrant partitions cleanly isolated per server.</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/mcp-gateway-3d.jpg" alt="ServerHub MCP Gateway and Host Diagnostics Control Plane in 3D" width="100%" />
      <br />
      <strong>MCP Gateway & Diagnostics</strong>
      <br />
      <sub>Expose 42 structured MCP tools with live SSE activity logs, health checks, and one-click host diagnostics.</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <img src="./docs/screenshots/logs-terminal-3d.jpg" alt="ServerHub Live Logs, Terminal Console, and REST API Client in 3D" width="88%" />
      <br />
      <strong>Live Logs, Integrated Terminal & REST API Client</strong>
      <br />
      <sub>Stream chunk-buffered logs with level filtering, run shell commands cross-platform, and inspect API latency in one split workbench.</sub>
    </td>
  </tr>
</table>

---

## Features

| Capability | What you get |
| --- | --- |
| **Server & Group Orchestration** | Fast config discovery/import, independent per-server lifecycle (`start`, `stop`, `restart`), and coordinated multi-server **Groups** |
| **Isolated Service Partitions** | Configure dedicated **Redis**, **Database**, and **Qdrant** partitions per server with namespace/port isolation and overview panel |
| **MCP Gateway (42 Tools)** | Built-in Model Context Protocol server with real-time `mcp_log` SSE streaming, connection checks, and tool inspection |
| **Observability & Alerts** | Live CPU, memory, disk, and process telemetry charts, listening **Ports** scanner, structured **Logs**, and configurable alert notifications |
| **Built-in Developer Suite** | Integrated **Terminal**, **REST API Client**, **Git Manager**, **Files** explorer, **Environments** manager, **Docker** panel, and **Doctor** diagnostics |
| **Remote & Local Runtimes** | Local runtime detection, **Remote Servers** management, and optional local **Ollama** integration — zero cloud-AI credentials required |
| **Cross-Platform Desktop Shell** | Native **Tauri v2** desktop wrapper (Windows x64, macOS Apple Silicon & Intel, Linux x64) with system tray, window controls, and macOS liquid glass support |
| **Signed Auto-Updates** | Built-in **Settings → About → Software Updates** flow using `tauri-plugin-updater` + `tauri-plugin-process`, with clean fallback to GitHub Releases when unsigned |

---

## Architecture

ServerHub ships a single codebase across **web**, **Docker**, and **Tauri v2 desktop** (with a compiled Bun sidecar backend):

```mermaid
flowchart LR
  UI["React 19 + Tailwind v4 UI<br/>(17 Views · Liquid Glass Shell)"]
  IPC["Tauri v2 Native Bridge<br/>(Window · Tray · Updater · Process)"]
  API["Express + SSE Backend<br/>(15 Services · SQLite Store)"]
  MCP["MCP Gateway<br/>(42 Tools · Live Logs)"]
  PARTS["Isolated Partitions<br/>(Redis · Database · Qdrant)"]
  GH["GitHub Releases<br/>(latest.json · .sig · SHA256SUMS)"]

  UI <-->|REST + SSE| API
  UI <-->|Desktop IPC| IPC
  API <--> MCP
  API <--> PARTS
  IPC -.->|Check & Install| GH
```

---

## UI & Core Components

<details open>
<summary><strong>Frontend Shell & Reusable Components (<code>src/components/</code>)</strong></summary>

| Directory | Components | Responsibility |
| --- | --- | --- |
| `src/components/shell/` | `AppShell`, `CommandPalette`, `SplitWorkbench` | Frameless desktop/web layout, sidebar navigation, keyboard command palette, and split workspace panels |
| `src/components/servers/` | `DockerPanel`, `PartitionEditor`, `PartitionsOverviewPanel` | Container management and per-server Redis / Database / Qdrant partition editing & overview |
| `src/components/ui/` | `DataTable`, `DialogAndMenu`, `LiquidGlass`, `Primitives`, `RuntimeIcon`, `Toast` | True Black design tokens, glass controls, accessible buttons/switches/skeletons, runtime icons, and notifications |
| `src/components/charts/` | `TelemetryChart` | Real-time dual-series CPU / Memory / network visualization |
| `src/components/modals/` | `ServerModals` | Fast server creation, editing, and automatic config import dialogs |

</details>

<details>
<summary><strong>17 Workspace Views (<code>src/pages/</code>)</strong></summary>

| Workspace Area | Views |
| --- | --- |
| **Operations** | `DashboardPage`, `ServersPage`, `GroupsPage`, `LogsPage`, `MetricsPage`, `AlertsPage` |
| **System & Containers** | `ProcessesPage`, `PortsPage`, `RemoteServersPage`, `EnvironmentsPage`, `DoctorPage` |
| **Developer Tools** | `TerminalPage`, `ApiClientPage`, `GitPage`, `FilesPage`, `McpPage`, `SettingsPage` |

</details>

<details>
<summary><strong>Backend Services (<code>server/</code>) & Desktop Runtime (<code>src-tauri/</code>)</strong></summary>

- **Backend (`server.ts` + 15 services):** `store.ts` (SQLite), `processManager.ts`, `mcpServer.ts` (42 tools), `dockerService.ts`, `doctorService.ts`, `apiClientService.ts`, `gitService.ts`, `terminalService.ts`, `fileService.ts`, `importDiscovery.ts`, `runtimeDetector.ts`, `systemMetrics.ts`, `alertNotifier.ts`, `remoteService.ts`, `ollamaService.ts`.
- **Desktop (`src-tauri/`):** `src/lib.rs` (sidecar lifecycle, tray icon, native window IPC, macOS liquid glass, guarded `tauri-plugin-updater` init), `tauri.conf.json`, `capabilities/default.json`, `Cargo.toml`.
- **Automation (`scripts/`):** `release-version.mjs`, `sync-version.mjs`, `configure-tauri-updater.mjs`, `generate-updater-manifest.mjs`, `build-sidecar.mjs`.

</details>

---

## Quick Start

### 1. Local Development (Web + Express Backend)

Requires **Node.js 22.5+**.

```bash
git clone https://github.com/notrealsuryansh/Server-Hub.git
cd Server-Hub
npm ci
npm run dev
```

Open `http://127.0.0.1:3000` (web/dev startup binds `127.0.0.1` by default, and the Tauri sidecar always stays localhost-only).

To explicitly opt in to LAN access in web mode on a trusted network:

```bash
SERVERHUB_HOST=0.0.0.0 npm run dev
# or with the production bundle:
node server.mjs --host 0.0.0.0
```

### 2. Docker / Docker Compose

```bash
docker compose up --build -d
```

- Web UI & API: `http://127.0.0.1:3000` (published on host loopback `127.0.0.1:3000:3000` by default; `SERVERHUB_HOST=0.0.0.0` is set inside the container so port forwarding and health checks work)
- Explicit LAN opt-in (trusted networks only): `SERVERHUB_PUBLISH_HOST=0.0.0.0 docker compose up -d`
- Persistent data volume: `/app/data` (`serverhub_data`)
- Health check endpoint: `GET /api/health`

### 3. Desktop Build (Tauri v2 + Embedded Sidecar)

Requires **Node.js 22+**, **Bun**, **Rust / Cargo**, and platform Tauri prerequisites.

```powershell
# Windows / macOS / Linux (PowerShell 7+)
./build.ps1 -Target auto
```

Or run web/frontend only:

```bash
npm run lint
npm run test:release-version
npm run build
```

---

## Auto-Update & CI/CD

ServerHub ships a full cross-platform GitHub Actions pipeline (`.github/workflows/ci-cd.yml`) covering **Typecheck & Sidecar Smoke Test**, **Docker Image Verification**, **4-Target Desktop Builds**, and **Atomic GitHub Releases**:

| Platform | Target Triple | Release Artifacts |
| --- | --- | --- |
| Windows x64 | `x86_64-pc-windows-msvc` | `.exe`, `.msi` (+ `.sig`) |
| macOS Apple Silicon | `aarch64-apple-darwin` | `.dmg`, `_aarch64.app.tar.gz` (+ `.sig`) |
| macOS Intel | `x86_64-apple-darwin` | `.dmg`, `_x64.app.tar.gz` (+ `.sig`) |
| Linux x64 | `x86_64-unknown-linux-gnu` | `.AppImage`, `.deb`, `.rpm` (+ `.sig`) |

### Release Versioning

- `vite.config.ts` + `scripts/release-version.mjs` embed `__APP_VERSION__` at build time (honoring `APP_VERSION` / `RELEASE_TAG` in CI, otherwise checking the latest public GitHub release for `notrealsuryansh/Server-Hub` with offline fallback to `package.json`).
- `scripts/sync-version.mjs` keeps `package.json` on full SemVer and syncs `src-tauri/tauri.conf.json` + `src-tauri/Cargo.toml` to a WiX-safe numeric `MAJOR.MINOR.PATCH` version.
- `publish-release` disambiguates macOS `.app.tar.gz` archives by architecture, generates Tauri v2 `latest.json`, and creates a clean `SHA256SUMS.txt`.

### Enabling Signed In-App Auto-Updates (Repo Owner Only — One-Time Setup)

End users **never** need to configure keys. Once the repo owner adds signing secrets, CI automatically injects `plugins.updater` + `createUpdaterArtifacts: true` via `scripts/configure-tauri-updater.mjs`:

```bash
# Run once locally on the maintainer machine
npx tauri signer generate -w ~/.tauri/serverhub.key
```

Add these secrets under **Settings → Secrets and variables → Actions**:

- `TAURI_SIGNING_PRIVATE_KEY` — contents of `~/.tauri/serverhub.key`
- `TAURI_SIGNING_PUBLIC_KEY` — contents of `~/.tauri/serverhub.key.pub`
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` — optional passphrase

Without those secrets, CI still builds unsigned installers safely and **Settings → About → Software Updates** falls back to checking public GitHub Releases.

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl + K` / `Cmd + K` | Open Command Palette |
| `Ctrl + ,` / `Cmd + ,` | Open Settings |
| `Ctrl + =` / `Ctrl + -` / `Ctrl + 0` | Zoom In / Out / Reset (`100%`) |

---

## Documentation

- [User Manual](./USER_MANUAL.md) — full operational guide, troubleshooting, and desktop notes
- [Review Notes](./REVIEW.md) — branding, release automation, and verification summary

## Privacy & Local-First Design

ServerHub does **not** require cloud-AI accounts, API keys, or external telemetry services. All managed servers, groups, partitions, logs, and settings stay local inside SQLite (`data/serverhub.db` or the OS app data directory). Local Ollama support remains available when installed.
