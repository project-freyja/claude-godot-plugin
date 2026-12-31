# Status

Read this first. Update it at the end of every session.

**Last updated:** 2026-12-31 (session 8)

## Where we are

Phase 1, See the project, complete: all nine read-only tools work and are
tested. Phase 2, Change the project, is under way: `godot_script_write`
(one undo step, decision 015), `godot_scene_open`, `godot_scene_save`,
`godot_editor_undo` / `godot_editor_redo`, which drive the editor's own
Undo and Redo menu items (decision 016), and the node mutations
`godot_node_create`, `set_property`, `move` and `delete`, built from the
Scene dock's undo recipes (decision 017), `godot_node_list_signals`,
`connect_signal` and `attach_script`, where creating a script or a method
stub shares the undo step with the node change (decision 018), and
`godot_scene_create`, `instantiate`, `close` and
`godot_editor_select_nodes` (decision 019). Phase 2 is complete: its exit
test is an integration test that creates a scene, adds three nodes,
instances main.tscn, attaches a new script, connects a signal with a
created stub, selects nodes, saves, then undoes six steps back to the bare
root with the script file gone, and closes the tab.

Phase 3, Run and watch, is under way: `godot_run_start`, `stop`, `status`
and `get_output` run the game as a child process of the server (decision
020) with its stdout and stderr captured and Godot's error blocks parsed
into `{kind, message, at: {file, line, func}, detail}`. The integration
suite builds a crashing scene through the tools, runs it headless and
reads the script error with its line and backtrace. The `ClaudeRuntime`
autoload connects the game back to the bridge and the editor relays
`godot_game_get_tree` and `godot_game_get_node` to it (decision 021);
`godot_run_start` reports `runtime_connected`, which arrives about 150 ms
after launch. `godot_game_capture_screenshot` returns the viewport as an
MCP image (decision 022). Phase 3's exit test is met as an integration
test: a scene whose script crashes in `_ready` is launched, the script
error comes back with its line and backtrace, `godot_script_write` fixes
it as one undo step, the relaunch is clean, the live tree shows the
node, and a 320x180 PNG of the window comes back (2026-12-31).
`godot_run_get_output` can wait for new output, an error block or exit,
and the server sends runtime errors and the exit as MCP log
notifications (decision 023). Phase 3 is complete.

Phase 4, Play it, is complete: `godot_game_send_input` feeds action,
key, mouse and wait events through `Input.parse_input_event` with holds
in frames, `godot_game_pause` and `godot_game_step` freeze and advance
the game (decision 024), and `godot_game_set_property` and
`godot_game_call_method` poke a live node (decision 025). The exit test
builds an arena with a blue player and a red goal, holds right through a
90-frame step, and judges from screenshot pixels alone that the player
left its start and the goal turned green, then cross-checks the game's
print and label (met 2026-12-31).

Phase 5, Resources and project settings, is complete: project settings
can be read by name or prefix and set as an undo step that saves
`project.godot` (`confirm: true` required), and the Input Map can be
listed, extended and trimmed with key, mouse and joypad bindings
(decision 026). An action added this way is seen by the next launched
game, which the integration suite checks with `godot_game_send_input`.
Resources can be read, created with properties and inline
sub-resources, changed and inspected for import settings, each write an
undo step that saves or deletes the file (decision 027). The suite makes
a material, a tileset and a gradient texture, changes the material and
undoes all four steps. `godot_script_get_class_info` describes an engine
class or a script from `ClassDB` and script reflection. The exit test
uses class info to find where a tileset and a material go, creates
both and an input action, wires them into a scene, launches it and sees
the game load both files and react to the action, then undoes all six
steps (met 2026-12-31).

Script diagnostics (`godot_script_get_errors`, and the feedback from
`godot_script_write`) come from the editor's GDScript language server
through a small LSP client in the Node server (decision 014). Structured
line, column, severity and message; warnings included; a parse error hides
warnings until fixed.

Tests exist on three layers (decision 013, commands in
`docs/CONVENTIONS.md`): server unit tests with in-process fake editor and
fake language server, GDScript tests for the codec and path guard, and
integration tests that call every tool through the built server. All pass
against Godot 4.7, from the user's terminal as well.

Phase 1's exit test is met: from a live Claude Code session,
`godot_scene_get_tree` described the sandbox scene with nothing pasted
(2026-12-31).

Observed: after launching the editor the bridge takes a few seconds to
start listening (two on a warm start, about ten cold). A ping in that
window returns `BRIDGE_DISCONNECTED`.

Observed: the editor's first save of the hand-written `sandbox/scenes/main.tscn`
normalized it (new scene uid, `unique_id` on every node, script uid). The
normalized file is committed; later saves leave it unchanged, so
`godot_scene_save` in tests does not dirty the tree.

Observed: `godot_script_write` used to leave the cached script flagged as
edited, so the next scene save wrote the tool's text back over the file,
even after undo removed it or the user edited it externally. Fixed by
reloading from disk (decision 015 addendum); the integration suite checks
that a scene save after undo does not recreate the file.

Observed: `sandbox/scenes/main.tscn` is a fixture the suites save and must
leave byte-identical. In session 5 an exit-test run killed mid-way left
its scene open across editor restarts, and a later save wrote the
Background rect as 2620x2700. Full live and headless runs on the restored
file change nothing. Check `git status` for it after an interrupted run.

Observed: a GDScript runtime error inside a handler made it return null,
which the dispatcher used to answer as `{}` with `ok: true`. It now answers
`INTERNAL_ERROR` and points at `godot_editor_get_log`.

Note: Claude Code starts the `godot` MCP server once per session, so tools
added mid-session are not visible to the session's own `mcp__godot__*`
tools until the server restarts. In practice it picked the new tools up
after the integration suite rebuilt `dist/`; if it does not, test with the
integration suite and confirm from a fresh session.

## Done

- Repo, layout, docs
- `sandbox/`: minimal Godot 4.7 project, one scene, one script, addon symlink
- `server/`: TypeScript MCP server, `BridgeClient` with token handshake,
  reconnect and timeouts, `forward()` helper for read tools, smoke test
- `addons/claude_bridge/`: EditorPlugin, loopback WebSocket server, JSON-RPC
  dispatcher with application error codes, `session.hello`, `system.ping`,
  token file, ring-buffer log, `codec.gd`
- Tools: `godot_ping`, `godot_project_get_info`, `godot_project_list_files`,
  `godot_scene_list_open`, `godot_scene_get_tree`,
  `godot_node_get_properties`, `godot_script_read`, `godot_script_search`,
  `godot_editor_get_log`, `godot_script_get_errors`, `godot_script_write`,
  `godot_scene_open`, `godot_scene_save`, `godot_editor_undo`,
  `godot_editor_redo`, `godot_node_create`, `godot_node_set_property`,
  `godot_node_move`, `godot_node_delete`, `godot_node_list_signals`,
  `godot_node_connect_signal`, `godot_node_attach_script`,
  `godot_scene_create`, `godot_scene_instantiate`, `godot_scene_close`,
  `godot_editor_select_nodes`, `godot_run_start`, `godot_run_stop`,
  `godot_run_status`, `godot_run_get_output`, `godot_game_get_tree`,
  `godot_game_get_node`, `godot_game_capture_screenshot`,
  `godot_game_send_input`, `godot_game_pause`, `godot_game_step`,
  `godot_game_set_property`, `godot_game_call_method`,
  `godot_project_get_setting`, `godot_project_list_settings`,
  `godot_project_set_setting`, `godot_input_list_actions`,
  `godot_input_set_action`, `godot_input_remove_action`,
  `godot_resource_read`, `godot_resource_create`,
  `godot_resource_set_property`, `godot_resource_get_import_settings`,
  `godot_script_get_class_info` (2026-12-31)
- Tests: `server/test/unit`, `server/test/integration`, `sandbox/tests`
  (2026-12-31)

## In progress

Phase 2 mutations. Done: `godot_script_write`, scene open and save, editor
undo and redo, every node tool, scene create, instantiate and close,
select_nodes, the four run tools, the live game tree and node tools, and
screenshots through the runtime autoload, a waiting output read with log
notifications, and game input, pause, step, property writes and method
calls, project settings, the input map, resource files and class info.
Phases 1 to 5 are complete.

## Next up

1. Phase 6 per `docs/PROJECT_PLAN.md`, or hardening: the items below
2. Forward `ClaudeBridgeLog` lines as JSON-RPC notifications
3. Consider a short connect retry in `BridgeClient` so a ping during editor
   startup waits instead of failing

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
- Launch the editor from the repo root with the command in
  `docs/CONVENTIONS.md`; the bridge log line `[claude_bridge] info: listening`
  on stdout confirms the addon started
