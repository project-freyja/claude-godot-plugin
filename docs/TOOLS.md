# MCP Tool Specification

Single source of truth for every tool the server exposes. Status column:
`planned`, `in progress`, `done`. Keep this file in sync with
`server/src/tools/`.

All tools return `{ ok: true, ...result }` or
`{ ok: false, code, message, hint? }`.

## Wire conventions

- **Tagged Variants.** Values JSON cannot carry are objects with a `$type`
  key, produced by the addon's `codec.gd` and accepted back by the same file
  on write tools. Examples: `{"$type":"Vector2","x":448,"y":238}`,
  `{"$type":"Color","r":0.85,"g":0.63,"b":0.4,"a":1,"html":"d9a166ff"}`,
  `{"$type":"NodePath","path":"Player"}`,
  `{"$type":"Resource","class":"Texture2D","path":"res://icon.svg"}`,
  `{"$type":"Node","class":"Node2D","path":"/root/EditorNode/.../Main"}`.
  Also covered: `Vector2i/3/3i/4/4i`, `Rect2/2i`, `Quaternion`, `Plane`,
  `AABB`, `Basis`, `Transform2D/3D`, `Projection`, `RID`, `Callable`,
  `Signal`. `StringName` becomes a plain string. Non-finite floats become
  `null`. Floats carry Godot's single-precision noise (`0.1199999973`); that
  is the stored value, not a bug.
- **Paths.** File tools accept `res://scripts/main.gd`, `scripts/main.gd`
  or `uid://...` and normalize them through `project_paths.gd`. Absolute
  paths, `user://`, and any `..` segment are refused with `INVALID_PATH`.
  Results always use `res://` paths.
- **Error codes.** The addon fails a request with a JSON-RPC error whose
  `data.code` is one of the codes below and whose `data.hint` is advice for
  Claude. The server passes both through. A JSON-RPC error without
  `data.code` becomes `GODOT_ERROR`.

## Error codes

| Code | Meaning |
| --- | --- |
| `BRIDGE_DISCONNECTED` | Editor bridge not reachable. Is the editor open with the addon enabled? |
| `LSP_DISCONNECTED` | The editor's GDScript language server is not reachable. Enable it in Editor Settings > Network > Language Server (default port 6005). Only script diagnostics need it. |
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
| `godot_project_get_info` | done | Project name, absolute path, Godot version, main scene, feature tags, rendering method, viewport size, autoloads, enabled editor plugins. |
| `godot_project_list_files` | done | List files under `res://` with their editor resource type. Params: `path`, `glob`, `type`, `recursive`, `include_sidecars`, `limit`. See details below. |
| `godot_project_get_setting` | done | One setting with its value, default and modified flag. Params: `name`. See details below. |
| `godot_project_list_settings` | done | Settings by name prefix, optionally only overrides. Params: `prefix`, `modified_only`. See details below. |
| `godot_project_set_setting` | done | Set or remove a setting and save `project.godot`, as an undo step. Destructive: `confirm: true`. Params: `name`, `value`, `confirm`. See details below. |
| `godot_input_list_actions` | done | The Input Map with each action's bindings. Params: `include_builtin`. See details below. |
| `godot_input_set_action` | done | Add an action or replace or extend its bindings, as an undo step. Params: `name`, `events`, `deadzone`, `mode`. See details below. |
| `godot_input_remove_action` | done | Remove a custom action, as an undo step. Params: `name`. See details below. |
| `godot_project_get_input_map` | planned | All input actions and their events. |
| `godot_project_set_input_action` | planned | Create or replace an input action. |

### scene

| Tool | Status | Purpose |
| --- | --- | --- |
| `godot_scene_list_open` | done | Scenes open in editor tabs, which is current. |
| `godot_scene_open` | done | Open a `.tscn` or `.scn` in an editor tab and make it current. Params: `path`. See details below. |
| `godot_scene_get_tree` | done | Node tree of the edited scene as JSON. Params: `root` (NodePath), `depth`, `include_properties`. See details below. |
| `godot_scene_save` | done | Save the current scene, a named open scene, or all open scenes. Params: `path`, `all`. See details below. |
| `godot_scene_create` | done | Create a new `.tscn` with one root node and open it. Params: `path`, `root_type`, `root_name`, `open`. See details below. |
| `godot_scene_instantiate` | done | Instance a saved scene under a node, as one undo step. Params: `scene`, `parent`, `name`, `properties`, `index`. See details below. |
| `godot_scene_close` | done | Close an open scene tab; refuses unsaved changes unless `discard_changes`. Params: `path`, `discard_changes`. See details below. |

### node

| Tool | Status | Purpose |
| --- | --- | --- |
| `godot_node_create` | done | Add a node of a built-in class under a parent, with name, properties and index. Params: `type`, `parent`, `name`, `properties`, `index`. See details below. |
| `godot_node_delete` | done | Remove a node and its children. Destructive: `confirm: true`. Params: `path`, `confirm`. See details below. |
| `godot_node_move` | done | Reparent or reorder a node. Params: `path`, `new_parent`, `index`, `keep_global_transform`. See details below. |
| `godot_node_get_properties` | done | All editor-visible properties of one node with type, value, default and inspector hints. Params: `path`, `only_modified`. See details below. |
| `godot_node_set_property` | done | Set one or more properties as one undo step; every value is type-checked before any is applied. Params: `path`, `properties`. See details below. |
| `godot_node_attach_script` | done | Attach an existing `.gd`, create and attach a new one in the same undo step, or detach. Params: `path`, `script`, `text`, `detach`. See details below. |
| `godot_node_connect_signal` | done | Connect a signal to a method on a target node, optionally creating the method stub. Params: `path`, `signal`, `target`, `method`, `binds`, `deferred`, `one_shot`, `create_method`. See details below. |
| `godot_node_list_signals` | done | Signals the node emits, with args and declaring class, and the scene's connections from and into it. Params: `path`, `include_internal`. See details below. |

### script

| Tool | Status | Purpose |
| --- | --- | --- |
| `godot_script_read` | done | Read a `.gd` file, or any text file in the project. Params: `path`, `max_bytes`. See details below. |
| `godot_script_write` | done | Write a text source file as one undo step, reload it if loaded, return the editor's diagnostics for the new text. Params: `path`, `text`, `check_only`. See details below. |
| `godot_script_get_errors` | done | Parse and analysis errors and warnings across the project, a directory or one file, from the editor's language server. Params: `path`, `glob`, `include_warnings`, `max_files`. See details below. |
| `godot_script_search` | done | Regex search over project text files, `.gd` by default. Params: `pattern`, `path`, `glob`, `case_sensitive`, `context`, `max_results`. See details below. |
| `godot_script_get_class_info` | done | Properties, methods, signals, enums and constants of an engine class or a script. Params: `class`, `include_inherited`, `filter`. See details below. |

### resource

| Tool | Status | Purpose |
| --- | --- | --- |
| `godot_resource_read` | done | Load a resource file or imported asset and list its properties. Params: `path`, `only_modified`. See details below. |
| `godot_resource_create` | done | Make a resource of an engine class with properties and save it as `.tres`/`.res`, as an undo step. Params: `type`, `path`, `properties`. See details below. |
| `godot_resource_set_property` | done | Set properties on a saved resource and save it, as an undo step. Params: `path`, `properties`. See details below. |
| `godot_resource_get_import_settings` | done | Importer, type and options from an asset's `.import` file. Params: `path`. See details below. |

### editor

| Tool | Status | Purpose |
| --- | --- | --- |
| `godot_editor_get_log` | done | Last N lines of the editor Output panel, falling back to the bridge's own log. Params: `count`, `source`. See details below. |
| `godot_editor_capture_viewport` | planned | Screenshot of the 2D or 3D editor viewport. |
| `godot_editor_select_nodes` | done | Select nodes in the Scene dock and inspector, or read the selection. Params: `paths`. See details below. |
| `godot_editor_undo` / `godot_editor_redo` | done | Step the editor's undo history, as Ctrl+Z does. Params: `steps`. See details below. |

### run

| Tool | Status | Purpose |
| --- | --- | --- |
| `godot_run_start` | done | Launch the project or one scene as a child process of the server. Params: `scene`, `headless`, `args`. See details below. |
| `godot_run_stop` | done | SIGTERM the running game, SIGKILL after a timeout. Params: `timeout_ms`. See details below. |
| `godot_run_get_output` | done | Captured stdout and stderr, with Godot's errors parsed into blocks; tail, follow with a cursor, or wait for output, an error or exit. Params: `after`, `count`, `stream`, `wait_ms`, `wait_for`. See details below. |
| `godot_run_status` | done | Running or not, pid, scene, command, uptime, exit code, counts. See details below. |

### game (answered inside the running game)

| Tool | Status | Purpose |
| --- | --- | --- |
| `godot_game_get_tree` | done | Live node tree of the running game, every node included; `/root` reaches autoloads. Params: `root`, `depth`, `include_properties`. See details below. |
| `godot_game_get_node` | done | Live properties of one node in the running game. Params: `path`, `only_modified`. See details below. |
| `godot_game_set_property` | done | Set properties on a live node, all or nothing, no undo. Params: `path`, `properties`. See details below. |
| `godot_game_call_method` | done | Call a method on a live node with decoded args; returns the encoded result. Params: `path`, `method`, `args`. See details below. |
| `godot_game_capture_screenshot` | done | The root viewport as a downscaled PNG, returned as an MCP image block. Params: `max_width`. See details below. |
| `godot_game_send_input` | done | Action, key, mouse and wait events in order, as taps or held halves. Params: `events`. See details below. |
| `godot_game_pause` / `godot_game_step` | done | Pause or resume the tree; run the paused game N frames. Params: `paused`; `frames`. See details below. |
| `godot_game_eval` | planned | Run a GDScript expression in the runtime. Destructive. |

## Tool details

Shapes of the tools marked `done`. `godot_ping` is covered by its description.

### `godot_project_get_info`

No params. Returns `name`, `project_path` (absolute, trailing slash),
`godot_version`, `main_scene` (res:// path, uid resolved), `features`
(string array), `rendering_method`, `viewport_size: {width, height}`,
`autoloads: [{name, path, singleton}]`, `editor_plugins` (plugin.cfg paths).

### `godot_project_list_files`

Params, all optional:

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | `res://` | Directory to list. |
| `glob` | string | none | Wildcard matched against the path relative to the project root. `*` matches any characters including `/`, `?` matches one. `*.gd` finds scripts anywhere. |
| `type` | string | none | Only files of this editor resource type: `GDScript`, `PackedScene`, `Texture2D`, `Resource`, ... |
| `recursive` | bool | true | Descend into subfolders. |
| `include_sidecars` | bool | false | Also list `.import` and `.uid` files. |
| `limit` | int, 1..5000 | 500 | Maximum files returned. |

Returns `path`, `files: [{path, type?}]` sorted by path, `total` (files
that matched, before `limit`) and `truncated`. `type` is omitted for files
the editor does not treat as resources. Skips `.godot`, `.git`, hidden
entries and any folder containing a `.gdignore`. Symlinked folders are
followed.

Errors: `INVALID_PATH`, `NOT_FOUND` when the directory does not exist.

### `godot_project_get_setting` and `godot_project_list_settings`

| Tool | Param | Type | Default | Meaning |
| --- | --- | --- | --- | --- |
| `get_setting` | `name` | string | required | `section/key`, as the Project Settings dialog shows it. |
| `list_settings` | `prefix` | string | `""` | Name prefix such as `display/` or `input/`. |
| `list_settings` | `modified_only` | bool | false | Only settings that differ from their default. |

A setting is `{name, value, default?, modified}`. `default` is Godot's
initial value and is absent for a custom setting, which always counts
as modified. `list_settings` returns `prefix`, `settings`, `total` and
`truncated` (at most 500 are returned). An empty prefix with
`modified_only` lists everything `project.godot` overrides. Errors:
`NOT_FOUND` for an unknown name.

### `godot_project_set_setting`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `name` | string | required | `section/key`. A custom setting uses its own section, such as `game/start_level`. |
| `value` | any | required | The new value; tagged Variants decode. `null` removes a custom setting. |
| `confirm` | bool | false | Must be `true`; the server refuses with `DESTRUCTIVE_CONFIRM` otherwise, before contacting the editor. |

Sets the value, saves `project.godot` and records a global-history undo
step (decision 026), so `godot_editor_undo` restores the previous value
and the file. An existing setting keeps its type: a string for an int is
refused, and an integral number is coerced to int where the setting
holds one. A whole number for a new custom setting is stored as an int.
Returns `name`, `value`, `previous`, `removed`, `created`, `saved`.
Errors: `DESTRUCTIVE_CONFIRM`, `GODOT_ERROR` for a name without a
section, a type mismatch or a failed save, `NOT_FOUND` when removing a
setting that does not exist. A running game keeps the settings it
started with.

### `godot_input_list_actions`, `godot_input_set_action` and `godot_input_remove_action`

| Tool | Param | Type | Default | Meaning |
| --- | --- | --- | --- | --- |
| `list_actions` | `include_builtin` | bool | false | Also list Godot's `ui_*` actions. |
| `set_action` | `name` | string | required | Action name, such as `jump`. |
| `set_action` | `events` | array, 1..32 | required | Bindings, below. |
| `set_action` | `deadzone` | float, 0..1 | current or 0.2 | Analog deadzone. |
| `set_action` | `mode` | `replace`, `append` | `replace` | Replace the bindings or add to them. |
| `remove_action` | `name` | string | required | A custom action; `ui_*` actions are refused. |

Bindings:

| `type` | Fields | Meaning |
| --- | --- | --- |
| `key` | `key`, `physical?` (default true), `modifiers?` `{shift, ctrl, alt, meta}` | A key by Godot name (`A`, `Space`, `Left`, `F1`). Physical binds the key's position, as the Input Map editor does by default. |
| `mouse_button` | `button` | `left`, `right`, `middle`, `wheel_up`, `wheel_down`, `wheel_left`, `wheel_right`, `xbutton1`, `xbutton2`, or an index. |
| `joypad_button` | `button` | `a`, `b`, `x`, `y`, `back`, `guide`, `start`, `left_stick`, `right_stick`, `left_shoulder`, `right_shoulder`, `dpad_up`, `dpad_down`, `dpad_left`, `dpad_right`, `misc1`, `paddle1`..`paddle4`, `touchpad`, or an index. |
| `joypad_motion` | `axis`, `axis_value?` (default 1, not 0) | `left_x`, `left_y`, `right_x`, `right_y`, `trigger_left`, `trigger_right`, or an index. |

An action is `{name, builtin, deadzone, events, modified}` and
`list_actions` returns `actions` and `count`. `set_action` and
`remove_action` write the `input/<name>` setting, save `project.godot`
and record an undo step; `set_action` returns the action plus `created`
and `saved`, `remove_action` returns `name`, `removed`, `saved`. New
bindings are for every device, as the editor makes them. A game must be
launched after the change to know a new action. Errors: `GODOT_ERROR`
naming the event index for a bad binding, for an empty binding list or
for removing a built-in action; `NOT_FOUND` for a missing action.

### `godot_resource_read`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | required | `res://` or project-relative path of a `.tres`, `.res` or imported asset. |
| `only_modified` | bool | false | Only properties that differ from the class default. |

Loads the resource and describes it as `godot_node_get_properties`
describes a node: `properties` entries with `name`, `type`, `value`,
`modified`, `default` (when modified), `hint`, `hint_string`. A property
holding another resource shows a `Resource` reference with its class
and, for a file, its path. Returns `path`, `class`, `script` (path or
null), `name`, `uid` (when the file has one) and `properties`. Errors:
`INVALID_PATH` outside the project, `NOT_FOUND`.

### `godot_resource_create`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `type` | string | required | An engine resource class that can be instantiated: `StandardMaterial3D`, `TileSet`, `Gradient`, `Curve`, `GradientTexture1D` ... |
| `path` | string | required | Where to save, ending in `.tres` or `.res`, inside the project and outside the addon. Folders are made as needed. |
| `properties` | object | `{}` | Property name to value, with the coercion of `godot_node_set_property`. |

A resource-typed property takes a reference, `{"$type": "Resource",
"path": "res://x.tres"}`, or a new inline resource, `{"$type":
"Resource", "class": "Gradient", "properties": {...}}`, which the file
stores as a sub-resource. Inline properties are set directly, so they
take tagged values (`{"$type": "Color", ...}`), not the shorthand
arrays. Every value is coerced before anything is made; a bad one saves
nothing. The save is a global-history undo step whose undo deletes the
file (decision 027). Refuses an existing path. Returns the resource as
`godot_resource_read` shows it with `only_modified`, plus `created`.
Errors: `GODOT_ERROR` for an unknown, non-resource or abstract class, an
existing path, a bad property or a failed save; `INVALID_PATH`.

### `godot_resource_set_property`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | required | A `.tres` or `.res` file inside the project. |
| `properties` | object | required | Property name to new value, all or nothing. |

Loads the file (the editor's cached instance when it has one, so open
scenes see the change), sets the values, saves, and records an undo
step that restores the previous values and saves again. Returns
`path`, `class`, `set`, `previous`, `saved`. Errors: `INVALID_PATH` for
scenes, scripts, imported assets or the addon; `NOT_FOUND`;
`GODOT_ERROR` for a bad value.

### `godot_resource_get_import_settings`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | required | An imported asset (texture, audio, model, font). |

Read-only. Parses `<path>.import` and returns `path`, `importer`,
`type`, `uid`, `imported_files` and `params` (the import options as
the Import dock shows them, `compress/mode`, `mipmaps/generate` ...).
Errors: `NOT_FOUND` when the file has no `.import` sidecar.

### `godot_script_get_class_info`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `class` | string | required | An engine class (`Node2D`), a global `class_name`, or a `res://` or project-relative script path. |
| `include_inherited` | bool | false | Also the members of ancestor classes. |
| `filter` | string | none | Keep only members whose name contains this, case-insensitive. |

Read-only. For an engine class: `kind: "engine"`, `api` (`core`,
`editor`, `extension`), `parent`, `inherits` (the chain up to
`Object`), `instantiable`, `is_node`, `is_resource`, `properties`
(`{name, type, hint?}`), `methods` (`{name, args: [{name, type,
default?}], returns, flags?}` with flags among `static`, `virtual`,
`const`, `vararg`), `signals` (`{name, args}`), `enums` (name to
constant map) and `constants` (integer constants outside enums). Types
are Variant type names, class names for objects and enum names for enum
properties; `Variant` where anything goes and `void` for no return.
For a script: `kind: "script"`, `path`, `global_class`, `extends` (the
base script's path or the engine base), `base_class`, `is_tool`, and
its own `properties`, `methods`, `signals` and `constants`; with
`include_inherited` also `inherited_properties`, `inherited_methods` and
`inherited_signals` from the engine base. Errors: `NOT_FOUND` for an
unknown class or script.

### `godot_script_read`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | required | File to read. |
| `max_bytes` | int | 262144 | Read at most this many bytes. |

Returns `path`, `text`, `size_bytes`, `line_count` (of the returned text),
`truncated` and `type` when the editor knows it. Any text file works, not
only `.gd`. A file containing NUL bytes is refused with `GODOT_ERROR`.

Errors: `INVALID_PATH`, `NOT_FOUND` (the hint says when the path is a
directory), `GODOT_ERROR` for unreadable or binary files.

### `godot_script_search`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `pattern` | string | required | PCRE2 regular expression, matched per line. |
| `path` | string | `res://` | Directory to search. |
| `glob` | string | `*.gd` | Wildcard on the project-relative path; `*` crosses folders. `*` alone searches every text file. |
| `case_sensitive` | bool | true | |
| `context` | int, 0..5 | 0 | Lines before and after each match. |
| `max_results` | int, 1..2000 | 200 | Matches to return. |

Returns `matches: [{path, line, text, before?, after?}]` (`line` is
1-based; `before` and `after` only when `context` > 0), `total` (matches
found), `truncated` and `files_searched`. Walks the same files as
`godot_project_list_files`, skipping binary files and files over 2 MiB.

Errors: `GODOT_ERROR` for an invalid regex or empty pattern,
`INVALID_PATH`, `NOT_FOUND`.

### Diagnostics (shared by `godot_script_get_errors` and `godot_script_write`)

Script errors come from the editor's GDScript language server (decision
014), which the server reaches on `127.0.0.1:6005` by default
(`--lsp-port`, `GODOT_LSP_PORT`). Each diagnostic is
`{path, line, column, end_line, end_column, severity, message}` with
1-based positions and `severity` one of `error`, `warning`, `information`,
`hint`. The analyzer only runs on files that parse, so a file with a parse
error reports no warnings until the parse error is fixed. Warnings follow
the project's GDScript warning settings.

### `godot_script_get_errors`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | `res://` | A `.gd` file, or a directory checked recursively. |
| `glob` | string | `*.gd` | Wildcard on the project-relative path, for directories. |
| `include_warnings` | bool | true | Include warnings in `diagnostics`; counts are always both. |
| `max_files` | int, 1..2000 | 200 | Files to check; `files_truncated` says if more matched. |

Returns `files_checked`, `files_truncated`, `error_count`, `warning_count`
and `diagnostics`. Each file is read through the editor and sent to the
language server as text, so unsaved editor buffers are not seen; the disk
content is what is checked.

Errors: `INVALID_PATH`, `NOT_FOUND`, `LSP_DISCONNECTED`, `TIMEOUT`.

### `godot_script_write`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | required | File to write. Missing folders are created. |
| `text` | string | required | Complete new content. |
| `check_only` | bool | false | Report diagnostics only; write nothing. |

Writes `.gd`, `.gdshader`, `.gdshaderinc`, `.json`, `.md`, `.txt`, `.cfg`,
`.csv` and similar text sources. Refuses with `INVALID_PATH`: scenes and
resources (`.tscn`, `.tres`, use the scene and resource tools),
`project.godot`, directories, paths outside `res://`, and anything under
`res://addons/claude_bridge/`, since the bridge cannot rewrite itself while
it is running the request.

The write is one `EditorUndoRedoManager` action named `Claude: write
<file>`: undo restores the previous content, or removes a file that was
new. If the editor has the script resource cached (attached to a node, open
in the script editor, or just seen by the filesystem scan) it is reloaded in
place with state kept, and `reloaded` is `true`; `reload_error` carries the
Godot error when the new text does not compile. The file is written even
when it has errors, so Claude can fix them in the next call. The reload
reads the file back from disk, so the editor never holds a copy it would
write over a later external edit, and undoing the creation of a file also
drops its cached resource (decision 015 addendum).

Returns `path`, `written`, `created`, `bytes`, `reloaded`, `reload_error?`
and `diagnostics`: `{available: true, error_count, warning_count,
diagnostics}` for `.gd` files, or `{available: false, reason|code, ...}`
when the file is not a script or the language server could not be reached
(the write still happened). With `check_only`: `path`, `written: false`,
`exists` and `diagnostics`.

Errors: `INVALID_PATH`, `GODOT_ERROR` (missing `text`, write failure).

### `godot_editor_get_log`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `count` | int, 1..500 | 50 | Lines to return from the end. |
| `source` | `editor` or `bridge` | `editor` | Where to read from. |

Returns `lines`, `source` and `total` (lines available before `count`).
`editor` reads the Output panel's text, which includes `print()` from the
editor and from a game run through the editor, warnings and errors. That
read walks the editor's own controls (`EditorLog` and its `RichTextLabel`),
which is not a scripting API; if a Godot version moves it, the tool returns
the addon's ring buffer instead and `source` says `bridge`. Only the panel's
visible text is read, so active Output filters hide lines here too.


### `godot_editor_undo` and `godot_editor_redo`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `steps` | int, 1..50 | 1 | Actions to undo or redo. Stops early when the history runs out. |

The same as Ctrl+Z and Ctrl+Shift+Z in the editor: the bridge triggers
the Scene menu's Undo and Redo items (decision 016), so the editor picks
the history to step, the newest of the global history (file writes, project
settings) and the current scene's history (node edits), and its own
bookkeeping stays right. Undo in the editor afterwards continues from the
same point.

Returns `requested`, `performed` (how many steps ran), `actions` (one
`{history, action}` per step, `history` being `global` or `scene` and
`action` the name shown in the editor, such as `Claude: write player.gd`),
`has_undo`, `has_redo` and `unsaved_scenes`. `performed: 0` with an empty
`actions` means there was nothing to undo or redo.

Errors: `GODOT_ERROR` when the editor's Scene menu cannot be found, which
means an editor build that lays out its menus differently from Godot 4.7.


### `godot_editor_select_nodes`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `paths` | string[] | omitted | Nodes to select, relative to the scene root. Omit to read the selection; `[]` clears it. |

Sets the editor selection, which the Scene dock and the inspector follow
(one node, or a multi-node edit for several). Selection is editor state,
not a project change, so no undo step. Returns `selected` (the paths now
selected, in the edited scene) and `missing` (requested paths that matched
no node).

Errors: `NOT_FOUND` when no scene is open; `GODOT_ERROR` when `paths` is
not an array.


### `godot_run_start`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `scene` | string | the main scene | A saved scene to run, res:// or project-relative. |
| `headless` | bool | false | Pass `--headless`: no window, no rendering; prints and errors still happen. |
| `args` | string[] | `[]` | Extra engine arguments. |

The server, not the editor, launches the game (decision 020): the editor's
executable (`godot_ping` reports `executable_path`), or `GODOT_BIN` /
`--godot <path>` when set, with `--path <project> [--headless] [scene]
[args] -- --claude-bridge-port=<port>`. The user argument after `--` is
reserved for the runtime autoload. One run at a time. The call waits
up to three seconds for the game's `ClaudeRuntime` autoload to connect to
the editor, and at least long enough to report a game that dies at once in
the same answer. Returns `running`, `pid`, `scene` (res:// or `null` for
the main scene), `command`, `runtime_connected` (the `godot_game_*` tools
work; `null` when the editor could not be asked), `exit_code`, `signal`,
`output` (the last 20 lines) and `errors` (as `godot_run_get_output`
parses them).

Errors: `GODOT_ERROR` when a game is already running; `INVALID_PATH` and
`NOT_FOUND` for the scene (the game loads it from disk, so save first);
`BRIDGE_DISCONNECTED` when no binary is configured and the editor is not
there to ask.

Before the spawn the editor rescans changed sources, as its own Play
does, so files saved since its last scan resolve by uid in the game
(decision 028); without an editor the launch goes ahead anyway.

### `godot_run_stop`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `timeout_ms` | int, 100..30000 | 5000 | Wait this long after SIGTERM before SIGKILL. |

Returns `stopped: true`, `pid`, `exit_code`, `signal`, `uptime_ms`,
`lines_total` and `errors_total`. `NOT_FOUND` when nothing is running.

### `godot_run_status`

No params. Returns `running`, `runtime_connected`, `pid`, `scene`,
`command`, `started_at` (ISO 8601), `uptime_ms` (`null` once stopped),
`exit_code`, `signal`, `lines_total` and `errors_total`. After a run ends the fields describe
that last run until the next start.

### `godot_run_get_output`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `after` | int | omitted | Only lines with `seq` greater than this; omit for the tail. |
| `count` | int, 1..1000 | 100 | Most lines to return. |
| `stream` | `stdout`, `stderr`, `all` | `all` | Filter. |
| `wait_ms` | int, 0..60000 | 0 | Block up to this long for what `wait_for` names. 0 answers at once. |
| `wait_for` | `any`, `error`, `exit` | `any` | A new line after the cursor (or after what exists now, without `after`), a complete error block in the range this call returns, or the game's exit. |

Returns `lines` (`{seq, stream, text, t_ms}`, `t_ms` since the start),
`errors`, `next` (pass as `after` to continue), `total` (lines captured
so far), `dropped` (lines evicted before `after`; the buffer keeps the
last 2000) and `more`. `errors` groups stderr into Godot's blocks:
`{seq, kind, message, at: {func, file, line}, detail}`, where `kind` is
`script_error`, `error`, `user_error`, `warning`, `script_warning`,
`user_warning` or `shader_error`, `at` comes from the indented `at:` line
and `detail` holds the rest of the block, such as the GDScript backtrace.
They are parsed from the whole buffer without `after`, and from the lines
after the cursor with it. With `wait_ms` the answer also carries
`waited_ms` and `timed_out`; a game that has exited answers at once.
One waiting call replaces a polling loop: `wait_for: "error"` after a
launch returns the first error block as soon as its last line is in,
`wait_for: "exit"` returns when the process ends.

The server also sends MCP logging notifications (`notifications/message`,
logger `godot_run`) as the game runs: one per error block, level `error`
(or `warning` for warning kinds) with the block as `data`, and one at
exit, level `info`, with `exit_code`, `signal` and `errors_total`. What a
client shows of them is its own choice (decision 023); the output tool is
the reliable path.


### `godot_game_get_tree`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `root` | string | the current scene | Relative to the current scene (`Player`, `.`), or absolute (`/root`). |
| `depth` | int, -1..64 | 10 | Levels below `root`; -1 for all. |
| `include_properties` | bool | false | Add each node's non-default properties, as tagged Variants. |

Answered by the `ClaudeRuntime` autoload inside the game, relayed by the
editor (decision 021). The live tree: every node is listed, including
those inside instanced scenes and nodes made at runtime, and `/root` shows
the tree root with the autoloads. Each node has `name`, `type`, `path`
(relative to the current scene, absolute outside it), `script`, `groups`,
`instance`, `properties` and `children`, or `child_count` where `depth`
runs out. Returns `scene_file_path`, `frame` (the game's process frame)
and `root`.

Errors: `RUNTIME_DISCONNECTED` when no game started by `godot_run_start`
is connected (a game run from the editor's Play button is not);
`NOT_FOUND` for the root path or when the game has no current scene;
`TIMEOUT` when the game does not answer within 10 s, as when it is frozen.

### `godot_game_get_node`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | required | Relative to the current scene, or absolute. |
| `only_modified` | bool | false | Only properties whose value differs from the default. |

The live counterpart of `godot_node_get_properties`, same shape plus
`frame`: `path`, `name`, `type`, `script` and `properties`, each with
`name`, `type`, `category`, `source`, `value`, `modified`, `default`,
`hint` and `hint_string`. Values are what the game holds now. Same
errors as `godot_game_get_tree`.


### `godot_game_capture_screenshot`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `max_width` | int, 16..3840 | 800 | Downscale (Lanczos) so the width is at most this; never upscaled. |

Waits for the next drawn frame inside the game, reads the root viewport,
downscales and encodes PNG. The MCP result has two blocks: a text block
`{ok, format, width, height, original_width, original_height, bytes,
frame}` and an image block (`image/png`, base64), so Claude sees the
picture directly (decision 022). About 300 ms end to end; a 960x540 flat
scene is a few kilobytes at 320 wide and under 10 KB at full size.

Errors: `GODOT_ERROR` for a headless game, which renders nothing, so
start it without `headless: true` when screenshots are wanted;
`RUNTIME_DISCONNECTED` and `TIMEOUT` as for the other game tools.


### `godot_game_send_input`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `events` | array, 1..64 | required | Events in order; each an object with `type`. |

Event types:

| `type` | Fields | Meaning |
| --- | --- | --- |
| `action` | `action`, `pressed?`, `frames?`, `strength?` | An Input Map action (`ui_right`, `jump`). |
| `key` | `key`, `pressed?`, `frames?`, `modifiers?` | A key by Godot name (`A`, `Space`, `Left`, `F1`); mapped to actions by the Input Map as a real key is. `modifiers` is `{shift, ctrl, alt, meta}`. |
| `mouse_button` | `button?`, `position`, `pressed?`, `frames?` | `left` (default), `right`, `middle`, `wheel_*`, `xbutton1/2` at viewport `[x, y]`. |
| `mouse_motion` | `position`, `relative?` | One motion event. |
| `wait` | `frames` | Idle before the next event. |

Without `pressed`, an action, key or mouse button is a tap: press, hold
`frames` process frames (default 6), release. `pressed: true` sends only
the press and the input stays held until an event or a later call sends
`pressed: false`, so inputs overlap and a hold can span a
`godot_game_step`. Events go through `Input.parse_input_event` inside the
game (decision 024), so action state, `_input` and `_unhandled_input` see
them as from a device. The call waits the holds out and one more frame
so the game has seen the last event, then returns `events`, `frames`
(waited), `frame_start`, `frame_end` and `paused`. A paused game receives
the events, but only nodes that process while paused react.

Errors: `GODOT_ERROR` naming the event index for an unknown action, key,
button or type, or a bad position; nothing is sent when any event is bad.
`RUNTIME_DISCONNECTED` and `TIMEOUT` as for the other game tools.

### `godot_game_pause` and `godot_game_step`

| Tool | Param | Type | Default | Meaning |
| --- | --- | --- | --- | --- |
| `godot_game_pause` | `paused` | bool | true | Pause, or resume with false. |
| `godot_game_step` | `frames` | int, 1..600 | 1 | Process frames to run before pausing again. |

Pause sets `SceneTree.paused`; the runtime keeps answering, so the tree,
properties and screenshots read a frozen game. Returns `paused`,
`was_paused`, `frame`. Step unpauses, waits `frames` process frames and
pauses again, so it always ends paused; a running game is paused first.
Returns `frames`, `was_paused`, `paused: true`, `frame_start`,
`frame_end`. Hold an input with `pressed: true` before a step to move
through it deterministically.

### `godot_game_set_property`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | required | NodePath relative to the current scene, or absolute. |
| `properties` | object | required | Property name to new value; same coercion as `godot_node_set_property`. |

Every value is coerced first and nothing is set when one is bad. Not an
undo step: the game is running and the scene file is untouched
(decision 025). `script` is refused as in the editor. Returns `path`,
`set` (the values the node now holds, encoded), `previous` and `frame`.
Errors: `NOT_FOUND` for the node, `GODOT_ERROR` naming the first bad
property.

### `godot_game_call_method`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | required | NodePath relative to the current scene, or absolute. |
| `method` | string | required | Any method of the class or script, setters included. |
| `args` | array | `[]` | Arguments in order; tagged Variants decode. |

Calls the method with `callv` and awaits a coroutine result. Returns
`path`, `method`, `result` (encoded), `result_type` (`int`, `Nil`,
`Vector2` ...), `frame_start`, `frame_end`. Errors: `NOT_FOUND` for the
node, `GODOT_ERROR` when the node has no such method. A wrong argument
count or type is a Godot script error printed to the game's stderr, which
`godot_run_get_output` shows; the call itself answers `Nil`.

### `godot_scene_list_open`

No params. Returns `scenes` (res:// paths of open tabs) and `current` (the
edited scene's path, `""` if none or unsaved).

### `godot_scene_get_tree`

Params, all optional:

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `root` | string | scene root | NodePath relative to the scene root to start from. |
| `depth` | int, -1..64 | 10 | Levels of children below the start node. `0` lists only that node and reports `child_count`. `-1` means unlimited (capped at 64). |
| `include_properties` | bool | false | Add `properties` per node. |

Returns `scene_file_path` and `root`, a node entry. Node entry fields:
`name`, `type` (built-in class), `path` (relative to the scene root, `"."`
for the root), and when present: `script` (res:// path or `<built-in>`),
`instance` (the sub-scene's path for instanced nodes), `unique_name`
(`true` when `%Name` access is on), `groups` (non-internal groups),
`instanced_children` (count of nodes inside an instanced sub-scene, which
are not listed), `children` (array of entries) or `child_count` (when
`depth` ran out), and `properties`.

`properties` holds the editor-visible properties whose value differs from
the class or script default, which is what the `.tscn` stores. Values are
tagged Variants. The entry is omitted when nothing differs. Node bookkeeping
fields (`name`, `owner`, `script`, `process_*`, `editor_description`) are
excluded. Use `godot_node_get_properties` for the full set.

Errors: `NOT_FOUND` when no scene is open or `root` does not resolve.


### `godot_scene_open`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | required | A `.tscn` or `.scn` file, as `res://scenes/main.tscn` or `scenes/main.tscn`. |

Opens the scene in an editor tab and makes it the edited scene, the one
`godot_scene_get_tree`, `godot_node_*` and `godot_scene_save` act on. A
scene that is already open is brought to the front. Opening changes no
project file, so it is not an undo step.

Returns `path`, `already_open`, `current` (the edited scene after the
call), `root: {name, type}` and `scenes` (every open scene).

Errors: `INVALID_PATH` for paths outside `res://` or files that are not
scenes, `NOT_FOUND` when the file does not exist, `GODOT_ERROR` when the
editor did not make it current (the scene failed to load; the editor shows
the error and `godot_editor_get_log` has it).

### `godot_scene_save`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | current scene | An open scene to save. It becomes the current scene first. |
| `all` | bool | false | Save every open scene instead; `path` is ignored. |

The editor's own save (`EditorInterface.save_scene`), so the `.tscn` is
written the way the editor writes it: the first save of a hand-written
scene normalizes it (regenerated `uid`, `unique_id` on every node, resource
uids). Saving is not an undo step; the edits it saved stay undoable, and
undoing them marks the scene unsaved again.

Returns `path`, `saved: true`, `was_unsaved` (whether the scene had
unsaved changes), `current` and `unsaved_scenes` (open scenes that still
have changes). With `all`: `all: true`, `saved` (the scenes that had
changes and were written) and `unsaved_scenes`.

Errors: `NOT_FOUND` when no scene is open or `path` is not an open scene
(call `godot_scene_open` first), `INVALID_PATH`, `GODOT_ERROR` when the
current scene has never been saved (it has no path and the bridge does not
show the Save As dialog) or the save failed.


### `godot_scene_create`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | required | The new file, res:// or project-relative, `.tscn` or `.scn`. Missing folders are created. |
| `root_type` | string | `Node2D` | Class of the single root node. |
| `root_name` | string | file name in PascalCase | Name of the root node. |
| `open` | bool | true | Open the scene in the editor and make it current. |

Writes a scene with one root node and refuses to overwrite anything.
Creating the file is not an undo step, like saving a new scene from the
editor (decision 019); the nodes added to it afterwards are. Returns
`path`, `root {name, type}`, `opened` and `current`.

Errors: `INVALID_PATH` for non-scene paths, paths outside the project or
inside the bridge; `GODOT_ERROR` when the file exists, the class is unknown
or abstract, or the save fails.

### `godot_scene_instantiate`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `scene` | string | required | The `.tscn` or `.scn` to instance. |
| `parent` | string | `.` | Parent node in the edited scene. |
| `name` | string | the scene's root name | Name of the instance; Godot makes it unique. |
| `properties` | object | `{}` | Properties set on the instance root, as `godot_node_set_property` encodes them. |
| `index` | int | last | Position among the parent's children. |

One undo step, built like the Scene dock's instance action: `add_child`,
`set_owner`, `move_child`, undo `remove_child`. The instance's own nodes
belong to it and are not editable or listed here; `godot_scene_get_tree`
shows `instance` and `instanced_children` on it. Returns `path`, `name`,
`type`, `instance` (the file), `parent`, `index`, `children`,
`properties_set` and `renamed`.

Errors: `INVALID_PATH` for a non-scene path; `NOT_FOUND` for the file,
the parent, or when no scene is open; `GODOT_ERROR` when the scene would
contain itself, fails to load, or a property does not coerce.

### `godot_scene_close`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | the current scene | An open scene to close. |
| `discard_changes` | bool | false | Drop unsaved changes instead of refusing. |

Closes the tab. With unsaved changes and no `discard_changes` the call
fails with a hint to save; with it, the scene is reloaded from disk first
so the editor shows no prompt. Returns `path`, `closed`, `discarded`,
`current` and `scenes` (the tabs left open).

Errors: `NOT_FOUND` when the scene is not open; `GODOT_ERROR` for unsaved
changes, or a scene that was never saved.

### `godot_node_get_properties`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | required | NodePath relative to the scene root. `"."` is the root. |
| `only_modified` | bool | false | Return only properties whose value differs from the default. |

Returns `path`, `name`, `type`, `script` (when attached) and `properties`,
an array in inspector order. Each entry:

| Field | Meaning |
| --- | --- |
| `name` | Property name as used by `get`/`set`. |
| `type` | Variant type name (`int`, `Vector2`, ...), the object class for object properties, or `Resource` for resource slots (allowed classes are in `hint_string`). |
| `category` | Class or script path that declares it, as the inspector groups them. |
| `source` | `class` for built-in properties, `script` for exported script variables. |
| `value` | Current value, tagged Variant. |
| `modified` | `true` when `value` differs from the class or script default. |
| `default` | The default, only present when `modified` is `true`. |
| `hint`, `hint_string` | Inspector hint when set: `range` with `"min,max,step"`, `enum` with the option names, `resource_type`, `file`, `layers_2d_render`, ... Unknown hints are `hint_<n>`. |

Same exclusions as `godot_scene_get_tree` properties. Both tools share one
reader (`addons/claude_bridge/property_reader.gd`), so `modified` means the
same thing in each.

Errors: `NOT_FOUND` when no scene is open or `path` does not resolve.


### Node mutations (shared by `godot_node_create`, `set_property`, `move`, `delete`)

Each call is one `EditorUndoRedoManager` action in the edited scene's
history, named `Claude: <verb> <node>`, built the way the editor's Scene
dock builds its own (decision 017). Undo from `godot_editor_undo` or
Ctrl+Z restores the tree exactly, and undoing back to the saved version
marks the scene clean again. Node paths are relative to the scene root;
`.` is the root. Every mutation returns `NOT_FOUND` when no scene is open
or a path misses.

Property values use the wire conventions above: tagged objects for
vectors, colors, paths and resources. As shorthand, `[x, y]` stands for a
`Vector2` (and `Vector2i`, `Vector3`, `Vector3i` by length), `[r, g, b]`
or `[r, g, b, a]` and html strings for a `Color`, and strings for
`StringName` and `NodePath`. Integral numbers fit `int` properties and
ints fit `float`. Anything else is `GODOT_ERROR` naming the type expected,
and nothing is applied. `script`, `owner` and `scene_file_path` are
refused with a pointer to the right tool.

### `godot_node_create`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `type` | string | required | Built-in class, such as `Sprite2D`. Must be a concrete `Node` subclass. |
| `parent` | string | `.` | Parent node path. |
| `name` | string | the class name | Made unique among siblings by the editor's rule (`Player2`); `renamed` reports it. |
| `properties` | object | `{}` | Set on the node before it is added. |
| `index` | int | last | Position among the parent's children. |

Returns `path`, `name`, `type`, `parent`, `index`, `properties_set` and
`renamed`. The node is owned by the scene root, so the scene file stores
it. Errors: `GODOT_ERROR` for an unknown, abstract or non-Node class or a
bad property, `NOT_FOUND` for the parent.

### `godot_node_set_property`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | required | The node. |
| `properties` | object | required | Name to value; at least one. |

All-or-nothing: a bad name or type fails the call with nothing applied.
`name` renames the node and the returned `path` reflects it. Returns
`path`, `set` (values as the node now reports them, so a clamped or
converted value shows its final form) and `previous`.

### `godot_node_move`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | required | The node to move; not the scene root. |
| `new_parent` | string | current parent | Reparent here. |
| `index` | int | last when reparenting | Position among the new parent's children. Required when not reparenting. |
| `keep_global_transform` | bool | true | Keep the node where it is on screen when reparenting. |

Uses `Node.reparent` and gives the node and the descendants the scene
owns back to the scene root, so the scene file keeps them. Fails with
`GODOT_ERROR` when the new parent already has a child of that name (rename
first), is the node itself or one of its descendants, or when there is
nothing to do. Returns `path`, `previous_path`, `parent`, `index`,
`previous_index`.

### `godot_node_delete`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | required | The node; not the scene root. |
| `confirm` | bool | false | Must be `true`; the server refuses with `DESTRUCTIVE_CONFIRM` otherwise, before contacting the editor. |

Removes the node and its subtree from the scene. The subtree stays alive
in the undo history, and undo puts it back at the same index with its
owners restored. Signal connections from other nodes to the deleted node
are kept on those nodes while it is gone. Returns `path`, `type`,
`deleted: true`, `descendants` and `parent`.


### `godot_node_list_signals`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | required | The node. |
| `include_internal` | bool | false | Also list non-persistent connections, which the editor makes for itself. |

Returns `signals` (`{name, args: [{name, type}], declared_in}`, sorted by
name; `declared_in` is the class or script path that declares the signal),
`connections` (from this node's signals) and `incoming` (from other nodes
into this node's methods). Each connection is `{signal, source, target,
method, binds, persistent, deferred, one_shot}`; `target` is a node path,
or `<Class>` for an object outside the scene. Only persistent connections
are stored in the scene file, so those are the default.

### `godot_node_connect_signal`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | required | The node that emits the signal. |
| `signal` | string | required | Signal name. |
| `target` | string | required | The node whose method is called. |
| `method` | string | `_on_<source>_<signal>` | Method on the target, source name in snake_case as the editor does. |
| `binds` | array | `[]` | Extra arguments appended to every call. |
| `deferred` | bool | false | `CONNECT_DEFERRED`. |
| `one_shot` | bool | false | `CONNECT_ONE_SHOT`. |
| `create_method` | bool | false | Append a stub for a missing method to the target's `.gd` script, in the same undo step. |

The connection is made with `CONNECT_PERSIST`, so the scene file stores
it. When the target has no such method (checked on its class and its
script chain) the call fails with `GODOT_ERROR` unless `create_method` is
true; then a stub in the editor's style is appended to the target's script,
typed from the signal's arguments and the binds (`func _on_input(event:
InputEvent, bind_0: int) -> void:`), and `diagnostics` for the script
come back. Returns `source`, `signal`, `target`, `method`, `binds`,
`deferred`, `one_shot`, `connected: true`, `method_created` and, when a
stub was added, `script` and `diagnostics`.

Errors: `NOT_FOUND` for the nodes or the signal, `GODOT_ERROR` when
already connected, when the method is missing without `create_method`, or
when the target has no `.gd` file to add it to.

### `godot_node_attach_script`

| Param | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | string | required | The node. |
| `script` | string | required unless `detach` | A `.gd` file, res:// or project-relative. |
| `text` | string | template | Content for a script that does not exist yet. The template is `extends <Class>` with an empty `_ready()`. |
| `detach` | bool | false | Remove the node's script instead. |

An existing file is loaded and attached. A missing file is created and
attached in one undo step (decision 018), so one Ctrl+Z removes both the
file and the attachment, and the new text's `diagnostics` come back.
Attaching the script a node already has is a no-op with `changed: false`.
Returns `path`, `script`, `created`, `changed`, `previous_script` (or
`null`), `diagnostics` when created, and `detached: true` for detach.

Errors: `INVALID_PATH` for non-`.gd` paths, paths outside the project or
the bridge's own scripts; `NOT_FOUND` for the node; `GODOT_ERROR` when the
file is not a script or there is no script to detach.

## Destructive tools

Require `confirm: true` and Claude should ask the user before calling unless
the user already asked for the change:
`godot_node_delete`, `godot_project_set_setting`, `godot_game_eval`,
any future tool that deletes files. The input map tools write
`project.godot` too but touch only their own `input/<name>` key and are
undoable, so they need no confirmation (decision 026).
