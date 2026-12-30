# claude-godot-plugin

A Godot 4 editor addon plus a local MCP server that lets Claude Code work
directly inside the Godot editor: read and edit scenes and scripts, run the
project, see errors, take screenshots, inject input, and inspect live game
state.

It runs entirely on your machine and authenticates through your existing
Claude Code login. No API key is involved.

## Layout

| Path | What it is |
| --- | --- |
| `addons/claude_bridge/` | GDScript editor addon. Hosts a local WebSocket bridge inside the Godot editor and exposes editor operations as JSON-RPC methods. |
| `server/` | TypeScript MCP server (stdio). Claude Code connects here. It forwards tool calls to the bridge and owns process-level work (launching the game, capturing stdout). |
| `sandbox/` | A throwaway Godot project used to develop and test the addon. Not the real game. |
| `docs/` | Architecture, conventions, tool spec, plan, decisions, status. Start with `docs/STATUS.md`. |

## Status

Pre-alpha. See [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md) for phases and
[docs/STATUS.md](docs/STATUS.md) for where things stand right now.

## Requirements

- Godot 4.7 (macOS build at `/Applications/Godot.app`)
- Node 22 or newer
- Claude Code (desktop app or CLI) signed in with a Claude subscription
