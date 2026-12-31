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

## 007. 2026-12-30. Addon symlinked into the sandbox

**Context.** Godot only loads addons from `res://addons/`. The addon source
lives at the repo root so it can be copied into any project.

**Decision.** `sandbox/addons/claude_bridge` is a relative symlink to
`../../addons/claude_bridge`, committed to git.

**Consequences.** One source of truth, live edits. Windows checkouts would need
symlink support enabled in git; not a concern today.

## 008. 2026-12-30. Session token lives in the project's `.godot/` folder

**Context.** Decision 005 said `user://`, but that directory is per-project
under `~/Library/Application Support` and the server would have to guess it.

**Decision.** Supersedes 005's location. The editor writes the token to
`res://.godot/claude_bridge/token`. The server takes the project path via
`--project` or `GODOT_PROJECT_PATH` (default: cwd) and reads it from there.
`.godot/` is already gitignored by Godot convention.

**Consequences.** A killed editor leaves a stale token behind; the next start
overwrites it, and a stale token never authenticates anything.

## 009. 2026-12-30. Server dependencies

`@modelcontextprotocol/sdk` (reference MCP implementation), `ws` (WebSocket
client), `zod` (tool input schemas). Dev: `typescript`, `tsx`, `@types/node`,
`@types/ws`. Nothing else without a new entry here.

## 010. 2026-12-31. Tagged dictionaries for non-JSON Variants

**Context.** Vectors, colors, paths and object references have no JSON form.
Options: stringify them (`"Vector2(1, 2)"`), positional arrays (`[1, 2]`),
or self-describing objects.

**Decision.** Objects with a `$type` key and named fields:
`{"$type": "Vector2", "x": 1, "y": 2}`. One file, `codec.gd`, owns both
directions. Colors also carry an `html` field for readability. Objects
become `{"$type": "Node"|"Resource"|"Object", ...}` references, never
their contents.

**Consequences.** Payloads are a little larger than arrays but Claude can
read them without a legend, and write tools can decode a value without
knowing the target property's type in advance. Floats show Godot's
single-precision noise; rounding would hide the stored value, so they are
left as is.

## 011. 2026-12-31. Application error codes travel in JSON-RPC `error.data`

**Context.** JSON-RPC reserves numeric codes; the tool contract in
`docs/TOOLS.md` uses string codes (`NOT_FOUND`, `INVALID_PATH`, ...). The
server used to collapse every editor error to `GODOT_ERROR`.

**Decision.** The dispatcher gives each application code a numeric JSON-RPC
code and puts the string name in `error.data.code`, with optional advice in
`error.data.hint`. The server trusts `data.code` when it is a known code and
falls back to `GODOT_ERROR` otherwise.

**Consequences.** Handlers write `Dispatcher.make_error(Dispatcher.NOT_FOUND,
message, hint)` and Claude sees the documented code. New codes need a line in
`rpc_dispatcher.gd`, `result.ts` and `docs/TOOLS.md`.

## 012. 2026-12-31. File reads go through the editor, with the path guard in the addon

**Context.** `docs/ARCHITECTURE.md` said the server refuses file operations
outside the project root, which suggested the Node side would read files
from disk. The server knows the project path, so it could.

**Decision.** File listing and reading are editor RPCs (`project.list_files`,
`script.read`). One GDScript helper, `project_paths.gd`, normalizes input
and refuses anything outside `res://`; every file-touching handler uses it.
The server stays a thin forwarder.

**Consequences.** Tools get `res://` and `uid://` resolution, the editor's
resource types and its `.gdignore` rules for free, and results match what
the FileSystem dock shows. The cost is that a file tool needs the editor
open, which every other tool needs anyway. Later write tools get the same
guard without new code.

## 013. 2026-12-31. Tests without test frameworks

**Context.** The server needs unit and integration tests; the addon's pure
helpers (codec, path guard) deserve tests too. Options were vitest or jest
for Node and GUT or gdUnit4 for GDScript.

**Decision.** Node's built-in `node:test` and `node:assert`, run through the
existing `tsx`, for the server. For GDScript, a 40-line runner
(`sandbox/tests/run.gd`) executed with `godot --headless --script`, and a
`test_case.gd` base that collects failures instead of aborting. Integration
tests drive the built server over stdio as a real MCP client against an
editor on `sandbox/`, spawning a headless one when none is listening.

**Consequences.** Zero new dependencies and nothing to install in the Godot
project. The GDScript runner has no mocking or fixtures; tests that need the
editor go in the integration suite instead. The integration suite needs a
Godot binary and takes about ten seconds when it has to start one.

## 014. 2026-12-31. Script diagnostics come from the editor's language server

**Context.** `godot_script_get_errors` and `godot_script_write` need parse
and analysis errors with positions. Godot 4.7 offers no scripting API for
them: `GDScript.reload()` returns only OK or `ERR_PARSE_ERROR`, and the
messages go to stderr and the Output panel as text. Options were scraping
the Output panel after a reload, or the editor's built-in GDScript language
server (LSP over TCP, port 6005, on by default).

**Decision.** The Node server keeps a minimal LSP client (`server/src/lsp.ts`)
that sends `textDocument/didOpen` with the text, waits for
`publishDiagnostics`, and sends `didClose`. Nothing else of the protocol is
used. New error code `LSP_DISCONNECTED` when it is off or on another port.

**Consequences.** Structured diagnostics with line, column, severity and
message, including warnings, for text that need not be on disk, in a few
milliseconds. This is the one place the server talks to the editor other
than through the bridge, and the one feature that needs an editor setting
left at its default. Probe results that shaped the tools: the analyzer does
not run on a file with a parse error, so such a file reports no warnings;
and the server's `didOpen` handler loads the script resource into the
editor's cache, which is why a fresh file can report `reloaded: true`.

## 015. 2026-12-31. File writes are undo steps that restore the previous content

**Context.** CLAUDE.md requires every editor mutation to be undoable. The
editor itself does not make file saves undoable, and the script editor's
own undo is per text buffer.

**Decision.** `script.write` commits an `EditorUndoRedoManager` action
whose undo rewrites the previous content, or deletes the file when it was
new, and reloads a cached script either way. The action lands in the global
history since it is not tied to a scene.

**Consequences.** Undo works from the editor's Edit menu and from Ctrl+Z
when the focus is not in a text editor with its own history. A write to a
script open in the script editor shows up there after the editor's own
external-change reload, which happens when it regains focus.

**Addendum 2026-12-31.** Two findings from testing undo against scene
saves. First, the editor's filesystem scan loads every script it sees into
the resource cache, and the original reload (`script.source_code = text`
then `reload(true)`) left that cached resource flagged as edited, which the
editor's next scene save flushed back to disk: a file removed by undo or
externally came back, and an external edit made after a tool write was
overwritten with the tool's text. The reload now goes through
`ResourceLoader.load(path, "", CACHE_MODE_IGNORE)`, which re-reads the file
into the same script object and clears the flag; `reload(true)` is still
called afterwards only for its error code. Reads and language-server checks
never set the flag. Second, undoing a file creation also detaches the cached
resource from its path (`resource_path = ""`), which takes it out of the
cache, so nothing can write it back.

## 016. 2026-12-31. Undo and redo go through the editor's Scene menu items

**Context.** `EditorUndoRedoManager` exposes `create_action`,
`commit_action` and `get_history_undo_redo` to scripts, but not `undo()` or
`redo()`. Each history's `UndoRedo` object does expose `undo()`, but the
manager keeps its own stacks per history to decide which history is newest
and what the Edit menu offers; stepping a `UndoRedo` directly leaves those
stacks stale, so the editor's Redo would stop matching what Claude undid,
and the user's Ctrl+Z would report the wrong action name.

**Decision.** `editor.undo` and `editor.redo` find the editor's Scene menu
(a `PopupMenu` named `Scene` whose items carry the `Undo` and `Redo`
shortcuts) and emit its `id_pressed` for that item, which is what Ctrl+Z
does. The tool reads the global and current-scene `UndoRedo` state before
and after to report which history moved and which action was undone.

**Consequences.** The editor decides which history to step and logs
"Global Undo: ..." or "Scene Undo: ..." in Output as usual. The lookup
depends on the editor's menu layout: it is anchored on the menu's name and
the shortcut names rather than item text or positions, falls back to any
menu holding both `Undo` and `Reload Saved Scene`, and returns
`GODOT_ERROR` naming the menus it found when neither matches. `Quit` is not
used as an anchor because on macOS with the native menu bar it lives in the
app menu. `PopupMenu.activate_item` is not exposed to scripts in 4.7, hence
the signal.

## 017. 2026-12-31. Node mutations copy the Scene dock's undo recipes

**Context.** Node create, set_property, move and delete must be single
undo steps that restore the tree exactly, including node ownership (what
the scene file stores) and sibling order. The editor's Scene dock already
encodes how to do this with `EditorUndoRedoManager`.

**Decision.** The handlers use the same operation sequences the dock does.
Create: `add_child(node, true)`, `set_owner(root)`, optional `move_child`,
`add_do_reference(node)`, undo `remove_child`. Delete: `remove_child`,
undo `add_child(node, true)`, `move_child(index)`, `set_owner(root)` on
every node of the subtree the root owned, `add_undo_reference(node)`.
Move: `reparent(new_parent, keep_global_transform)` then `set_owner(root)`
on the owned subtree, `move_child` for the index, mirrored for undo.
set_property: `add_do_property` and `add_undo_property` per property, after
every value passed `property_writer.gd`, so a bad value applies nothing.
The actions carry a Node of the edited scene, so the manager files them in
that scene's history and `godot_editor_undo` reports `history: "scene"`.
Destructive confirmation (`confirm: true` for delete) is enforced in the
server before any bridge call, with the `DESTRUCTIVE_CONFIRM` code.

**Consequences.** Undo from the editor's menu and from the tool behave the
same, the Scene dock and inspector refresh through the editor's usual
signals, and undoing back to the saved version marks the scene clean. A
reparent into a parent that already has a child of the same name is
refused rather than auto-renamed, so paths Claude holds stay valid.
Type coercion lives in one static, headless-testable file rather than in
each handler.

## 018. 2026-12-31. A file write and a node change can share one undo step

**Context.** Attaching a new script, and connecting a signal while adding
the method stub, each change a file and a node. Decision 015 puts file
writes in the global history and decision 017 puts node edits in the
scene's. Two steps would make the user undo twice for one request, and
undoing only the node half leaves a stray file.

**Decision.** `EditorUndoRedoManager.create_action` is given the node as
`custom_context`, which fixes the action's history to the edited scene's
before any operation is added. The manager files an object with no
history of its own (the bridge's handler) into the pending action's
history, so the write operations join the node operations in that scene
step. `attach_script` with a new file uses two handler methods,
`_do_attach_new` (write, load, `set_script`) and `_undo_attach_new`
(`set_script(previous)`, remove, evict); `connect_signal` with
`create_method` adds the script's before and after text as write
operations around `connect` and `disconnect`.

**Consequences.** One Ctrl+Z reverts the request as the user sees it. The
step lives in the scene's history, so it is undoable only while that scene
is the current one, which matches the editor's own attach-script action.
Redo re-creates the file from the text captured at the time, and redoing
the connect re-appends the stub, so a redo chain reproduces the file.

## 019. 2026-12-31. Creating a scene file and selecting nodes are not undo steps

**Context.** `godot_scene_create` writes a new `.tscn` and opens it;
`godot_editor_select_nodes` changes the Scene dock selection. Every other
mutation is an `EditorUndoRedoManager` action (decision 015).

**Decision.** Neither is an undo step. The editor itself does not record
Scene > New Scene or saving a new file in any history, and a selection
change is editor state, not project state. A created scene has no history
until nodes are added, so there is nothing for Ctrl+Z to revert; the user
closes the tab and deletes the file, as they would for a scene they made
by hand. `godot_scene_create` refuses to overwrite, so it can never
destroy work. `godot_scene_instantiate` is a normal scene-history action.

**Consequences.** The Phase 2 exit test shows a built scene undoing back
to its bare root, not to no file. Tools that only change what the user is
looking at (select, future focus or tab switching) follow the same rule.

## 020. 2026-12-31. The server launches the game, not the editor's Play button

**Context.** `EditorInterface.play_main_scene()` runs the game under the
editor's debugger: output lands in the Output panel, the debugger pauses
the game on the first script error, and there is no pid or exit code to
report. The alternative is a child process of the Node server.

**Decision.** `godot_run_start` spawns Godot from the server with
`--path <project>`, the scene, and `-- --claude-bridge-port=<port>` for
the runtime autoload to find the bridge. The binary is the editor's own
(`OS.get_executable_path()` over the bridge) unless `GODOT_BIN` or
`--godot` says otherwise. The server keeps the last 2000 lines of stdout
and stderr and parses Godot's error blocks (`SCRIPT ERROR:` headers with
their `at:` and backtrace lines) into structured errors. One run at a
time; the game dies with the server.

**Consequences.** Full stdout and stderr, a pid, and a game that keeps
running through its own errors, which is what an agent needs to read a
stack trace and relaunch. No editor debugger: breakpoints, remote tree and
live properties come from the runtime autoload (decision 004) instead.
The game has no connection to the editor, so prints do not reach the
Output panel; `godot_run_get_output` is the place to read them.

## 021. 2026-12-31. Game calls are relayed through the editor's bridge

**Context.** Decision 004 puts a `ClaudeRuntime` autoload in the game and
has it connect to the bridge as `role=runtime`. The server then needs a
way to reach it, and the autoload must never act in a game the user runs
or ships.

**Decision.** The runtime dials the editor's bridge on loopback, says
`session.hello` with the project's session token (read from
`res://.godot/claude_bridge/token`) and answers `game.*` requests. The
server keeps its one connection to the editor; a `game.*` call from it is
taken by a prefix handler in the dispatcher, written to the newest open
runtime connection with a relay id, and awaited frame by frame until the
answer or a 10 s timeout. Dispatcher handlers may therefore be coroutines:
`handle_text` awaits them, which costs nothing for plain ones. The
autoload is inert unless two things hold: the game was launched by an
editor build (`OS.has_feature("editor")`) and `--claude-bridge-port=<n>`
appears among the user arguments, which only `godot_run_start` passes.
The plugin registers the autoload when enabled and on `_enter_tree` for a
project that enabled the plugin earlier, so `project.godot` gains an
`[autoload]` entry pointing into the addon.

**Consequences.** One socket on the server side and one token everywhere.
A game started from the editor's Play button, or an export, has no
connection and the `godot_game_*` tools say `RUNTIME_DISCONNECTED`. The
relay adds a frame of latency, about 20 ms end to end in practice. The
autoload line in `project.godot` ships with the project file; exports of
it carry an inert node, and `must be compiled out` from decision 004 is
met by the feature check rather than by export filters.

## 022. 2026-12-31. Screenshots are MCP image blocks, sized for a model

**Context.** A screenshot could be written to a file for the user to
open, or returned to Claude. Phase 3's exit test is Claude confirming a
fix from a screenshot, which means Claude has to see it.

**Decision.** `godot_game_capture_screenshot` returns the PNG as an MCP
image content block next to a text block with the dimensions, and
downscales to 800 pixels wide by default, since a model reads a game
frame at that size as well as at full resolution and the payload stays
small. The image travels base64 inside the JSON-RPC relay, so the
WebSocket buffers on both ends of the relay are 8 MiB instead of Godot's
64 KiB default. No file is written; a later tool may add `save_to`.

**Consequences.** Every screenshot costs tokens in proportion to its
pixels, which the default keeps modest, and `max_width` trims it further
for a quick look. Headless games cannot render, so the integration test
for this tool opens a game window for a few seconds; machines without a
display skip it with `GODOT_MCP_NO_WINDOW=1`.

## 023. 2026-12-31. Live game output: a waiting read, plus MCP log notifications

**Context.** Phase 3 wanted runtime errors and prints streamed rather
than polled. MCP has no channel that puts text in front of the model
unasked; a server can send `notifications/message` log entries, and each
client decides whether a model ever sees them. Claude Code keeps them in
its logs.

**Decision.** Two things. `godot_run_get_output` takes `wait_ms` and
`wait_for` and blocks inside the server until a new line, a complete
error block or the game's exit, so one call replaces a polling loop and
the answer arrives the moment the event does. Separately, the server
declares the logging capability and sends one log notification per error
block and one at exit, for clients that surface them. No custom
notification method: nothing standard would deliver it.

**Consequences.** A long wait holds one MCP request open; the cap is
60 s and the game's exit ends it early. An error block is reported only
once its last line has had 60 ms to arrive, since Godot prints the
header, the `at:` line and the backtrace as separate writes. The
notifications cost nothing when ignored.

## 024. 2026-12-31. Game input goes through `Input.parse_input_event`, timed in frames

**Context.** Input could be faked by setting `Input.action_press` state,
by calling the game's handlers directly, or by feeding real events. Games
read input three ways: polled action state, `_input` callbacks and
`_unhandled_input` through the viewport.

**Decision.** `godot_game_send_input` builds `InputEvent` objects and
hands them to `Input.parse_input_event`, which updates action state and
dispatches through the viewport, the same path a device takes; a key
event therefore triggers the actions the Input Map binds it to. Holds
are measured in process frames, not milliseconds, and the runtime waits
the frames out before answering, so a sequence is deterministic and a
`pressed: true` hold can be carried across `godot_game_step`. The
`ClaudeRuntime` autoload processes while the tree is paused so pause,
step and reads work on a frozen game.

**Consequences.** No per-game hooks: any Godot input handling works.
Frame-based timing means wall-clock duration varies with the frame rate
(a headless game runs unthrottled). Mouse events carry a position but
do not move the OS cursor, so hover effects that depend on the real
pointer are not exercised.

## 025. 2026-12-31. Live game writes are not undo steps, and a method call can run anything

**Context.** Editor mutations all go through `EditorUndoRedoManager`
(CLAUDE.md). `godot_game_set_property` and `godot_game_call_method`
change a running game instead.

**Decision.** Live writes bypass undo: the game state is transient, the
scene file is untouched, and the editor's undo history belongs to the
editor. `set_property` reuses the editor's `PropertyWriter` coercion and
is all or nothing, and it returns the previous values so a caller can
restore them. `call_method` can call any method of the class or script,
including ones that free nodes or quit; the transcript shows every call
and the game is the user's sandbox, so no allowlist.

**Consequences.** A poke is undone by poking back or relaunching. A
wrong argument list is reported by Godot on stderr, not by the tool.
The Phase 4 exit test reads its verdict from screenshot pixels with a
small PNG decoder in the test helpers, so the test needs no image
dependency.

## 026. 2026-12-31. Project settings are undo steps that save at once; the input map needs no confirmation

**Context.** `ProjectSettings.set_setting` changes only memory until
`ProjectSettings.save()` rewrites `project.godot`, and CLAUDE.md says to
ask before changing that file. Phase 5 wants settings and input actions
editable, and its exit test creates an action.

**Decision.** Every settings write (`set_setting`, `set_action`,
`remove_action`) is one global-history undo step whose do and undo both
set the value and save, so Ctrl+Z restores the file as well as the
value. `godot_project_set_setting` keeps the planned `confirm: true`
gate, since it can change anything: the main scene, the renderer, the
autoloads. The input map tools write only their own `input/<name>` key,
cannot remove a built-in `ui_*` action and are undoable, so they need
no gate: a Claude asked to "add a jump action" should just do it.
Settings are read through `ProjectSettings.get_property_list`, so
built-in defaults appear alongside overrides, and a setting's default
comes from `property_get_revert`.

**Consequences.** Saving on every write keeps the file and the editor's
dialog in step and costs a file write per call. The save rewrites
`project.godot` in Godot's own layout; a hand-formatted file loses its
formatting on the first write, as it would through the editor. The
sandbox fixture round-trips byte-identical. A running game sees none of
it until relaunched.

## 027. 2026-12-31. Resource files are made and changed through the editor's cache, as undo steps

**Context.** A `.tres` could be written as text, as scripts are, or
built as a `Resource` and saved with `ResourceSaver`. Text would need
Claude to know the file format; objects give property validation for
free. Resource tools also had to fit the undo rule.

**Decision.** `godot_resource_create` instantiates the class, sets
coerced properties and calls `ResourceSaver.save`; its undo step
deletes the file and detaches the cached instance from the path, as
script-write undo does, so nothing writes it back.
`godot_resource_set_property` loads through `ResourceLoader`, which
returns the editor's cached instance when one exists, so a material on
an open scene changes on screen; its undo sets the previous values and
saves again. The codec decodes `{"$type": "Resource", "class": ...,
"properties": ...}` into a new instance, so sub-resources (a gradient
in a gradient texture) are made in the same call and saved inline.
`PropertyReader` and `PropertyWriter` now take any `Object`, which
is what they always used.

**Consequences.** Only engine classes can be created; a script-backed
resource would need the script set after creation, which is a later
tool. Inline sub-resource properties are set with `Object.set`, not the
writer, so they take tagged values only. Import settings are read, not
written: changing them means a reimport, which the editor owns.

## 028. 2026-12-31. The runner asks the editor to scan sources before launching

**Context.** The Phase 5 exit test launched a scene referencing two
`.tres` files the bridge had just saved, and the game warned `invalid
UID ... using text path instead` for both. The editor assigns a uid
when a file is saved and keeps it in memory; the `.godot/uid_cache.bin`
a game process reads is written by the editor's filesystem scan. The
editor's own Play runs `scan_changes` first, which the bridge's spawned
game (decision 020) did not.

**Decision.** `godot_run_start` calls `editor.scan_sources` before
spawning: `EditorFileSystem.scan_sources()`, waited on up to 5 s. A
failure or a missing editor is logged and the launch goes ahead, since
the fallback to text paths still works.

**Consequences.** A launch costs a source scan, milliseconds on the
sandbox and proportional to changed files elsewhere. Scenes and
resources the bridge saves resolve by uid in the game as they do in
the editor.
