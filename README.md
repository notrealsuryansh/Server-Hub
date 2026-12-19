# TUI

TUI is a local-first universal server manager, MCP gateway, and host diagnostics workspace.

## Release versioning

The frontend build queries the public GitHub Releases API for the latest `notrealsuryansh/TUI` release and uses its `tag_name` (with a leading `v` removed) in the application About display and compiled assets. If GitHub is unavailable or has no usable release tag, the build uses the checked-in `package.json` version. This is build-time only; the application never needs GitHub access at runtime and no credentials are used.

## Cloud configuration

TUI does not require Google AI Studio, Gemini credentials, or other cloud-AI configuration. Local Ollama functionality remains available through the existing runtime detection and server integrations.
