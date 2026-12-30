# Status

Read this first. Update it at the end of every session.

**Last updated:** 2026-12-30

## Where we are

Phase 0, Foundation, nearly complete. The full chain works end to end:
MCP client over stdio to `server/`, WebSocket to the editor addon, `godot_ping`
answers with the live Godot version. Verified against a headless editor with
`server/scripts/smoke.mjs`. `.mcp.json` registers the server with Claude Code
and `claude mcp list` sees it. The one unverified step is calling `godot_ping`
from an interactive Claude Code session, which needs the user to approve the
project server once.

## Done

- Repo, layout, docs
- `sandbox/`: minimal Godot 4.7 project, one scene, one script, addon symlink
- `server/`: TypeScript MCP server, `BridgeClient` with token handshake,
  reconnect and timeouts, `godot_ping` tool, smoke test script
- `addons/claude_bridge/`: EditorPlugin, loopback WebSocket server, JSON-RPC
  dispatcher, `session.hello` and `system.ping`, token file, ring-buffer log

## In progress

Nothing.

## Next up

1. User: open a Code session in this folder, approve the `godot` MCP server
   when asked, open `sandbox/` in the Godot editor, ask Claude to call
   `godot_ping`
2. Phase 1: read-only tools. Start with `godot_project_get_info` and
   `godot_scene_get_tree`, which need the `Codec` helper for Variants
3. Forward `ClaudeBridgeLog` lines to the server as JSON-RPC notifications

## Open questions

- License (MIT suggested, none chosen)
- Game repo location: separate repo is the plan, sandbox stays throwaway
- Port and token configurable from the editor UI, or config only

## Environment notes

- Godot 4.7.stable at `/Applications/Godot.app`
- Node v23.9.0, npm 11.5.2
- Home directory is itself a git repo; this is a nested repo inside it
- Shell profile prints `[MC] Loading theme: default` on every command; ignore it
- No standalone `claude` CLI. Bundled binary path is in `docs/CONVENTIONS.md`
