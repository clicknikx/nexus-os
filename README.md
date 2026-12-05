# Nexus OS

A local-first, multi-model AI workspace for collaborative agent teams, coding missions, isolated container verification, voice interaction, and QR-paired mobile remote control. Built on Node.js 24+ and SQLite with zero external cloud dependencies for workspace state.

## Quick start

```bash
npm ci
npm start
# Open http://127.0.0.1:4317
```

## Connect models

1. Open **Connections** in the dashboard.
2. Save an official API key for **Claude API** (`ANTHROPIC_API_KEY`), **OpenRouter** (`OPENROUTER_API_KEY`), **DeepSeek** (`DEEPSEEK_API_KEY`), **Venice AI** (`VENICE_API_KEY`), or **Lutheos** (`LUTHEOS_API_KEY`). On Windows, saved API keys are encrypted at rest with the current user's DPAPI credentials.
3. For local models (**Ollama**, **LM Studio**, **vLLM**), configure **Local Gateway** (defaults to `http://127.0.0.1:11434/v1`, or set `NEXUS_LOCAL_GATEWAY_URL` and optional `NEXUS_LOCAL_GATEWAY_KEY`), or use **Add connection** for any custom HTTPS or loopback OpenAI-compatible base URL.
4. Select an operating mode, launch a session, pick participants from connected providers, and click **Create session**.

| Mode | How a turn works |
| --- | --- |
| Jarvis | The main model develops the idea. Mention collaborators for additional perspectives. |
| Ultron | The main model explores alternatives. Invite other models individually or together. |
| Ultron → Jarvis | Chat with the main model, then use `@delegate` to turn its plan into worker assignments. |
| Jarvis → Ultron | Chat with the main model, then use `@delegate` to assign exploratory work. |

Plain messages go to the main model. `@Gemini` selects one teammate, `@main @Gemini` selects both, and `@all` invites the entire team for that turn. Each invited model receives the team roster, attributed conversation history, and ranked project memory.

## Agent OS & isolated execution

Open **Agent OS** from the dashboard (or hand off an existing conversation) to run multi-stage missions:

1. **Friday** researches optional public HTTPS URLs (with SSRF protection rejecting loopback, RFC1918, and link-local addresses) or search queries.
2. **Veronica** generates or modifies code—either directly or via the embedded **DeepSeek Harness** (`@deepseek-ai/dsh-*`) agent loop over a bounded project snapshot.
3. **Hardened Docker verification** runs JavaScript (`node:24-alpine`) or Python (`python:3.13-alpine`) entrypoints inside an offline, read-only Linux container (`--network=none --read-only --cap-drop=ALL --security-opt=no-new-privileges --user=65534:65534 --pids-limit=48 --memory=160m --cpus=0.5`), streaming mission files via stdin with zero host mounts.
4. **Review & export** shows before/after file diffs, check stdout/stderr, a sandboxed web preview (`CSP` isolated), ZIP export, and folder export.

## Projects, memory & phone remote

- **SQLite project isolation:** Each project keeps separate sessions, pinned memory notes, and imported text files. Workspace state lives in `.nexus/` (override with `NEXUS_DATA`).
- **Encrypted HTTPS phone remote:** **Pair phone** generates a self-signed TLS listener on the chosen LAN interface, displays a SHA-256 certificate fingerprint and QR code, and uses an 8-digit one-time pairing code with HttpOnly cookies, origin validation, and brute-force throttling.
- **Voice & optional computer use:** Supports Whisper STT + local speech synthesis (`VoiceStudio` bridge or browser speech) and an optional TernaryPilot visual locator (`install-ternary.ps1`).

## Environment variables

| Variable | Purpose |
| --- | --- |
| `PORT` | Dashboard port (default `4317`) |
| `NEXUS_DATA` | Workspace data directory (default `.nexus/`) |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_WORKSPACE_ID` | Official Anthropic Claude API credentials |
| `OPENROUTER_API_KEY` / `DEEPSEEK_API_KEY` / `VENICE_API_KEY` / `LUTHEOS_API_KEY` | Provider API keys |
| `NEXUS_LOCAL_GATEWAY_URL` / `NEXUS_LOCAL_GATEWAY_KEY` | Local OpenAI-compatible server URL and optional key |

## Verification

```bash
npm test
```

Integration tests run against isolated local HTTP/HTTPS fixtures and cover multi-model routing, planner handoffs, cross-project memory isolation, cancellation, hardened Docker invocation arguments, TLS phone pairing/rate-limiting, and DPAPI credential persistence.

## License

MIT — see [LICENSE](LICENSE).
