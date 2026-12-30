# Project Plan

Build in vertical slices. Each phase ends with something you can watch work
in the sandbox project. Dates are rough targets, not promises.

## Phase 0: Foundation (today)

- [x] Repo, layout, `.gitignore`
- [x] `CLAUDE.md`, conventions, architecture, tool spec, decision log, status
- [x] Sandbox Godot project with one scene and one script
- [x] Server scaffold: `package.json`, tsconfig, MCP SDK, one `ping` tool
- [x] Addon scaffold: `plugin.cfg`, `EditorPlugin`, WebSocket bridge, `ping`
- [x] Smoke test: MCP client to editor round trip (`server/scripts/smoke.mjs`)
- [x] Register with Claude Code (project `.mcp.json`, listed as pending approval)
- [ ] Approve the server in a fresh session and call `godot_ping` with the editor open

Done when: `claude mcp add` registers the server and `godot_ping` returns the
Godot version string from the live editor.

## Phase 1: See the project

Read-only tools. No mutations yet, so nothing can break.

- `godot_project_get_info`, `godot_project_list_files`
- `godot_scene_list_open`, `godot_scene_get_tree`
- `godot_node_get_properties`
- `godot_script_read`, `godot_script_search`, `godot_script_get_errors`
- `godot_editor_get_log`
- Codec for Vector2/3, Color, NodePath, Rect2, Transform, Resource refs

Done when: Claude can describe the sandbox scene accurately without the user
pasting anything.

## Phase 2: Change the project

Mutations, all undoable.

- `godot_node_create`, `godot_node_set_property`, `godot_node_move`,
  `godot_node_delete`
- `godot_node_attach_script`, `godot_node_connect_signal`
- `godot_script_write` with parse error feedback
- `godot_scene_save`, `godot_scene_create`, `godot_scene_instantiate`,
  `godot_scene_open`
- `godot_editor_undo` / `redo`, `godot_editor_select_nodes`

Done when: Claude builds a new scene from a verbal description, attaches a
script, and the user can Ctrl+Z each step.

## Phase 3: Run and watch

Process control and the runtime agent.

- `godot_run_start`, `godot_run_stop`, `godot_run_get_output`,
  `godot_run_status`
- Runtime autoload connects to bridge
- `godot_game_get_tree`, `godot_game_get_node`
- `godot_game_capture_screenshot`
- Error and print streaming from runtime

Done when: Claude launches the game, sees a runtime error with a stack trace,
fixes the script, relaunches, and confirms the fix with a screenshot.

## Phase 4: Play it

- `godot_game_send_input` (keys, mouse, actions)
- `godot_game_pause`, `godot_game_step`
- `godot_game_set_property`, `godot_game_call_method`
- `godot_editor_capture_viewport`

Done when: Claude can move the player, reach a trigger, and report what
happened from screenshots alone.

## Phase 5: Resources and project settings

- `godot_resource_*` tools
- `godot_project_get_setting` / `set_setting`
- Input map tools
- `godot_script_get_class_info` from `ClassDB`

Done when: Claude can create a material, a tileset and an input action
without hand-editing files.

## Phase 6: Polish and hardening

- Session token auth, reconnect logic, timeouts
- Payload caps and depth limits everywhere
- `godot_game_eval` behind confirm
- Test suite: server unit tests, addon integration test against sandbox
- Install guide, demo recording

## After that

Start the actual game. The plugin keeps evolving as the game needs it, but
from here the game repo drives priorities.

## Ideas parked

- Asset generation hooks (image, audio) with auto-import
- Export build trigger
- Headless mode without editor
- Diff preview before applying scene changes
- Git checkpoint tool before large edits
- Test runner integration (GUT or gdUnit)
