# MCP Tool Specification

Single source of truth for every tool the server exposes. Status column:
`planned`, `in progress`, `done`. Keep this file in sync with
`server/src/tools/`.

All tools return `{ ok: true, ...result }` or
`{ ok: false, code, message, hint? }`.

## Error codes

| Code | Meaning |
| --- | --- |
| `BRIDGE_DISCONNECTED` | Editor bridge not reachable. Is the editor open with the addon enabled? |
| `RUNTIME_DISCONNECTED` | No running game connected. Use `godot_run_start`. |
| `NOT_FOUND` | Node, file or resource path does not exist. |
| `INVALID_PATH` | Path escapes the project root or is malformed. |
| `GODOT_ERROR` | Godot returned an error. `message` carries its text. |
| `TIMEOUT` | Operation did not complete in time. |
| `DESTRUCTIVE_CONFIRM` | Tool requires explicit confirmation param. |

## Tools

### system

| Tool | Status | Purpose |
| --- | --- | --- |
| `godot_ping` | done | Round trip to the editor. Returns Godot version, project name and path, bridge uptime. |

### project

| Tool | Status | Purpose |
| --- | --- | --- |
| `godot_project_get_info` | planned | Project name, Godot version, main scene, autoloads, project root path. |
| `godot_project_list_files` | planned | List files under `res://` with optional glob and type filter. |
| `godot_project_get_setting` | planned | Read a `ProjectSettings` key. |
| `godot_project_set_setting` | planned | Write a `ProjectSettings` key. Destructive: requires `confirm: true`. |
| `godot_project_get_input_map` | planned | All input actions and their events. |
| `godot_project_set_input_action` | planned | Create or replace an input action. |

### scene

| Tool | Status | Purpose |
| --- | --- | --- |
| `godot_scene_list_open` | planned | Scenes open in editor tabs, which is current. |
| `godot_scene_open` | planned | Open a `.tscn` in the editor. |
| `godot_scene_get_tree` | planned | Node tree of the edited scene as JSON. Params: `root` (NodePath), `depth`, `include_properties`. |
| `godot_scene_save` | planned | Save the current scene or a named one. |
| `godot_scene_create` | planned | New scene with a root node type, saved to a path. |
| `godot_scene_instantiate` | planned | Instance a PackedScene under a parent node. |

### node

| Tool | Status | Purpose |
| --- | --- | --- |
| `godot_node_create` | planned | Add a node of a type under a parent, with name and optional properties. |
| `godot_node_delete` | planned | Remove a node and its children. Destructive. |
| `godot_node_move` | planned | Reparent or reorder a node. |
| `godot_node_get_properties` | planned | All exported and editor-visible properties with current values and types. |
| `godot_node_set_property` | planned | Set one or more properties. Validates type before applying. |
| `godot_node_attach_script` | planned | Attach an existing or new script. |
| `godot_node_connect_signal` | planned | Connect a signal to a method on a target node. |
| `godot_node_list_signals` | planned | Signals the node emits and existing connections. |

### script

| Tool | Status | Purpose |
| --- | --- | --- |
| `godot_script_read` | planned | Read a `.gd` file. |
| `godot_script_write` | planned | Write a `.gd` file and trigger reload. Returns parse errors if any. |
| `godot_script_get_errors` | planned | Current parse and analysis errors across the project. |
| `godot_script_search` | planned | Grep across scripts with a regex. |
| `godot_script_get_class_info` | planned | Methods, properties, signals of a built-in class, from `ClassDB`. |

### resource

| Tool | Status | Purpose |
| --- | --- | --- |
| `godot_resource_read` | planned | Read a `.tres` or inspect a resource's properties. |
| `godot_resource_create` | planned | Create a resource of a type with properties, save to path. |
| `godot_resource_set_property` | planned | Modify a saved resource. |
| `godot_resource_get_import_settings` | planned | Import options for an asset. |

### editor

| Tool | Status | Purpose |
| --- | --- | --- |
| `godot_editor_get_log` | planned | Last N lines of the editor Output panel. |
| `godot_editor_capture_viewport` | planned | Screenshot of the 2D or 3D editor viewport. |
| `godot_editor_select_nodes` | planned | Set editor selection, so the user sees what Claude is pointing at. |
| `godot_editor_undo` / `godot_editor_redo` | planned | Step the undo history. |

### run

| Tool | Status | Purpose |
| --- | --- | --- |
| `godot_run_start` | planned | Launch the project or a scene as a child process. Returns pid. |
| `godot_run_stop` | planned | Kill the running game. |
| `godot_run_get_output` | planned | Stdout, stderr and runtime errors since last call or last N lines. |
| `godot_run_status` | planned | Running or not, uptime, runtime connected or not. |

### game (requires runtime connection)

| Tool | Status | Purpose |
| --- | --- | --- |
| `godot_game_get_tree` | planned | Live scene tree with optional properties. |
| `godot_game_get_node` | planned | Live properties of one node. |
| `godot_game_set_property` | planned | Poke a live value for debugging. |
| `godot_game_call_method` | planned | Call a method on a live node with args. |
| `godot_game_capture_screenshot` | planned | Viewport PNG, base64, downscaled. |
| `godot_game_send_input` | planned | Key, mouse, or action press and release. |
| `godot_game_pause` / `godot_game_step` | planned | Pause and advance N frames. |
| `godot_game_eval` | planned | Run a GDScript expression in the runtime. Destructive. |

## Destructive tools

Require `confirm: true` and Claude should ask the user before calling unless
the user already asked for the change:
`godot_node_delete`, `godot_project_set_setting`, `godot_game_eval`,
any future tool that deletes files.
