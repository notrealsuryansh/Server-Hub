# TUI

<div align="center">

<img src="docs/tui-dashboard-3d.svg" alt="TUI dashboard in a dark glass 3D perspective" width="100%" />

### The command center for every server you own.

Local-first infrastructure management for developers who want one calm, fast workspace for servers, observability, terminals, Git, APIs, and MCP.

[![Local-first](https://img.shields.io/badge/architecture-local--first-ff2d55?style=for-the-badge)](#why-tui) [![Tauri](https://img.shields.io/badge/desktop-Tauri-111318?style=for-the-badge&logo=tauri)](#run-locally) [![TypeScript](https://img.shields.io/badge/frontend-TypeScript-111318?style=for-the-badge&logo=typescript)](#development)

</div>

## Why TUI

TUI is a universal server manager and host diagnostics workspace. It brings the everyday tools around infrastructure into a single desktop-style interface, while keeping your data and integrations close to your machine.

- **See the whole system** — dashboard health, CPU, alerts, ports, processes, and telemetry at a glance.
- **Operate with confidence** — start, stop, restart, inspect, and group local or remote servers.
- **Stay in flow** — integrated terminal, logs, file browser, Git manager, API client, and MCP tooling.
- **Keep control local** — no Google AI Studio, Gemini, or cloud-AI credentials are required.

## What’s inside

| Area | Capabilities |
| --- | --- |
| **Workspace** | Dashboard, server inventory, groups, Server Doctor |
| **Observe** | Logs, metrics, processes, ports, and alerts |
| **Developer** | Terminal, Git Manager, Files, API Client, MCP Server |
| **Infrastructure** | Remote Servers and environment configuration |
| **Desktop shell** | Tauri desktop app, resizable sidebar, command palette, light/dark themes |

## Interface preview

The hero artwork above is a lightweight vector preview of the current dashboard language: black-glass surfaces, Liquid Glass controls, a pink operational accent, and dense information arranged for quick scanning. The real UI is built in React and adapts to the live state of your hosts.

## Run locally

### Requirements

- Node.js 20+
- npm (or another package manager compatible with the lockfile)
- Rust toolchain only for the native Tauri build

### Start the web workspace

```bash
npm install
npm run dev
```

Open the local URL printed by the development server.

### Build the production frontend

```bash
npm run build
```

### Build the desktop application

```bash
npm run build:desktop
```

The desktop build bundles the Vite frontend, the Rust-powered sidecar, and the Tauri shell.

## Development

Useful commands:

```bash
npm run lint                 # TypeScript validation
npm run test:release-version # Release version tests
npm run build:server        # Bundle the local server
npm run dev:tauri           # Run the desktop shell in development
```

The frontend entry point is [`src/App.tsx`](src/App.tsx). Routes live in [`src/pages`](src/pages), shared UI primitives in [`src/components/ui`](src/components/ui), and the native shell in [`src-tauri`](src-tauri).

## Release versioning

The frontend build queries the public GitHub Releases API for the latest `notrealsuryansh/TUI` release and uses its `tag_name`—with a leading `v` removed—in the About display and compiled assets. If GitHub is unavailable or has no usable release tag, the build falls back to the checked-in `package.json` version. This happens at build time only; the application does not need GitHub access at runtime and no credentials are used.

## Project status

TUI is actively evolving. The current focus is a reliable local server workspace with a polished desktop shell, strong diagnostics, and practical developer tooling.

## Software updates and release signing

Settings → About includes **Check for Updates** and a **Download & Install** link backed by the public GitHub Releases API. The `/api/updates/check` endpoint is intentionally crash-safe: if GitHub is unavailable, or if a build is unsigned, the app reports the fallback state instead of attempting a native updater operation.

To enable signed Tauri updater artifacts in GitHub Actions, generate the signing key once on the maintainer machine:

```bash
npx tauri signer generate -w ~/.tauri/serverhub.key
```

Add these repository secrets under GitHub → Settings → Secrets and variables → Actions:

- `TAURI_SIGNING_PRIVATE_KEY` — contents of `~/.tauri/serverhub.key`
- `TAURI_SIGNING_PUBLIC_KEY` — contents of `~/.tauri/serverhub.key.pub`
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` — optional password used during key generation

Never commit the private key. End users do not need to generate keys or configure secrets; only the repository maintainer does this once.

## License

See the repository for licensing details.
