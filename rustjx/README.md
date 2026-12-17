# ServerHub RustJX + Axum Integration

This directory houses the native RustJX companion server (`rustjx` + `axum` + `tokio` + `sysinfo`) designed for standalone release builds (`cargo rustjx build`) while preserving compatibility with the existing Node/Express + SQLite process/PTY runtime when Cargo is not installed or live interactive terminal/SQLite routes are active.

## Architecture Compatibility Audit

| Subsystem | Compatible with RustJX / Axum | Preserved in Node (`server.ts`) | Notes |
| --- | --- | --- | --- |
| Public/docs static HTML (`/about`) | Yes (`staticHtml = true`) | Fallback SPA | Embedded directly in binary; zero credentials/logs |
| Host telemetry (`/api/metrics`, `/api/telemetry/sse`) | Yes (`sysinfo` + bounded `tokio::sync::broadcast`) | Live fallback on Express SSE | Bounded buffer drops lagged frames cleanly |
| Command validation & runtime probe (`/api/runtime/probe`) | Yes (`tokio::process::Command`, arg array) | `server/runtimeDetector.ts` | No shell interpolation; workspace path containment |
| Stateful process tree, SQLite WAL DB, MCP RPC, interactive PTY | Hybrid / Gradual migration | Preserved (`server.ts`) | Kept intact until `rustc`/`cargo` toolchain is present on target build host |

## JS Engine Selection (V8 vs Boa)

* **V8 (`rustjx` default feature `v8`)**: Recommended for multi-request SSR throughput and full React 19 concurrent SSR compatibility.
* **Boa (`--no-default-features --features boa`)**: Pure-Rust JS engine eliminating external C++ V8 linkage for smaller constrained environments and simplified Windows MSVC cross-compilation.

## Build & Run Commands

```bash
# Install RustJX CLI
cargo install cargo-rustjx --locked

# Development
cd rustjx && cargo rustjx dev

# Production binary (default V8 SSR)
cd rustjx && cargo rustjx build --release

# Production binary (pure-Rust Boa SSR)
cd rustjx && cargo rustjx build --release --no-default-features --features boa

# Windows standalone executable target (from Linux/macOS cross-compile or Windows host)
cargo build --release --target x86_64-pc-windows-msvc
```

## Security Controls

* Binds `127.0.0.1:3000` by default (`SERVERHUB_BIND` override supported).
* Optional `SERVERHUB_AUTH_TOKEN` Bearer token validation for non-loopback / remote requests.
* Never statically generates private dashboards, `.env` secrets, or live log buffers (`static_html = false`).
