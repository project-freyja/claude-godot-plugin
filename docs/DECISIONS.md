# Decision Log

Append-only. One entry per decision. To reverse one, add a new entry that
supersedes it.

Format: number, date, title, context, decision, consequences.

---

## 001. 2026-12-30. Two-process design: Node MCP server plus GDScript addon

**Context.** MCP could be implemented directly in GDScript, or the whole thing
could be a Node process that edits `.tscn` files on disk without the editor.

**Decision.** A Node MCP server (official SDK, stdio) talks to a GDScript
editor addon over a local WebSocket. The editor does editor things; Node does
MCP and process management.

**Consequences.** Two codebases, two languages. In exchange: undo integration,
live editor state, real parse errors, and a maintained MCP implementation.
Editing `.tscn` on disk would have been simpler but blind.

## 002. 2026-12-30. TypeScript for the server, not Python

**Context.** Node 23 and Python 3.13 are both installed. No `uv`.

**Decision.** TypeScript. The MCP TypeScript SDK is the reference
implementation, `ws` is trivial, and zod gives schema plus docs in one place.

**Consequences.** `npm install` is a setup step. Fine.

## 003. 2026-12-30. WebSocket with JSON-RPC 2.0 between server and editor

**Context.** Options were raw TCP with newline-delimited JSON, HTTP polling, or
WebSocket.

**Decision.** WebSocket. Godot's `WebSocketPeer.accept_stream()` handles
framing; Node's `ws` handles the client. JSON-RPC 2.0 gives request ids and
notifications for free, which the log stream needs.

**Consequences.** Slightly more handshake code in GDScript than raw TCP.

## 004. 2026-12-30. Runtime autoload for live game access

**Context.** Godot's editor debugger protocol is internal and version-specific.
Reading game state from outside needs something inside the game.

**Decision.** The addon registers a `ClaudeRuntime` autoload when enabled. It
connects back to the bridge as `role=runtime` and only activates when launched
by the server or a debug flag is set.

**Consequences.** The autoload exists in the project's settings. Must be
compiled out of exports and must never ship active.

## 005. 2026-12-30. Loopback only, token on connect

**Context.** A local WebSocket that can edit and run arbitrary code is a
target if exposed.

**Decision.** Bind to 127.0.0.1 only. Editor writes a random token to
`user://claude_bridge_token` on start; server reads and sends it on connect.

**Consequences.** No remote use. Acceptable for a laptop-local tool.

## 006. 2026-12-30. Default port 6505

**Context.** Needs a port unlikely to collide with common dev servers.

**Decision.** 6505, configurable in the addon's editor settings and via
`GODOT_BRIDGE_PORT` on the server.
