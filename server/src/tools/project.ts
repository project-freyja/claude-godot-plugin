import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { BridgeClient } from "../bridge.js";
import { fail, toMcp } from "../result.js";
import { forward } from "./forward.js";

/** project.* tools: read-only views of ProjectSettings and the project's files. */
export function registerProjectTools(server: McpServer, bridge: BridgeClient): void {
  server.registerTool(
    "godot_project_get_info",
    {
      title: "Get Godot project info",
      description:
        "Returns the open project's name, absolute path, Godot version, main scene, " +
        "feature tags, rendering method, viewport size, autoloads (name, path, singleton) " +
        "and enabled editor plugins. Call this first to orient in an unfamiliar project.",
      inputSchema: {},
    },
    () => forward(bridge, "project.get_info"),
  );

  server.registerTool(
    "godot_project_list_files",
    {
      title: "List project files",
      description:
        "Lists files under res:// with their resource type as the editor sees it (GDScript, " +
        "PackedScene, Texture2D, ...). Skips .godot, .git, hidden entries, folders with a " +
        ".gdignore, and .import/.uid side files unless include_sidecars is set. Results are " +
        "sorted by path and capped by limit; total and truncated say whether more matched.",
      inputSchema: {
        path: z
          .string()
          .optional()
          .describe("Directory to list, res:// or relative to the project root. Default: the root."),
        glob: z
          .string()
          .optional()
          .describe(
            "Wildcard pattern matched against the path relative to the project root. " +
              "* matches any characters including '/', ? matches one. Example: '*.gd', 'scenes/*.tscn'.",
          ),
        type: z
          .string()
          .optional()
          .describe("Only files of this resource type, such as 'GDScript' or 'PackedScene'."),
        recursive: z.boolean().optional().describe("Descend into subfolders. Default true."),
        include_sidecars: z
          .boolean()
          .optional()
          .describe("Also list .import and .uid side files. Default false."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(5000)
          .optional()
          .describe("Maximum files to return. Default 500."),
      },
    },
    (params) => forward(bridge, "project.list_files", params),
  );

  server.registerTool(
    "godot_project_get_setting",
    {
      title: "Read a project setting",
      description:
        "One setting from project.godot, by section/key name (display/window/size/viewport_width). " +
        "Returns name, value, default (when Godot has one) and modified: whether the value differs " +
        "from the default. A custom setting has no default. NOT_FOUND for an unknown name.",
      inputSchema: { name: z.string().describe("section/key, as the Project Settings dialog shows it.") },
    },
    (params) => forward(bridge, "project.get_setting", params),
  );

  server.registerTool(
    "godot_project_list_settings",
    {
      title: "List project settings by prefix",
      description:
        "Settings whose name starts with prefix, each as godot_project_get_setting returns it. " +
        "With modified_only, only those that differ from their default: an empty prefix with " +
        "modified_only then shows everything project.godot overrides. Returns prefix, settings, " +
        "total and truncated (at most 500).",
      inputSchema: {
        prefix: z.string().optional().describe("Name prefix, such as display/ or input/. Default: all."),
        modified_only: z.boolean().optional().describe("Only settings changed from their default. Default false."),
      },
    },
    (params) => forward(bridge, "project.list_settings", params),
  );

  server.registerTool(
    "godot_project_set_setting",
    {
      title: "Set a project setting",
      description:
        "Sets one setting and saves project.godot, as an editor undo step. value must match the " +
        "setting's current type (tagged Variants decode); a custom setting takes any value, and " +
        "value null removes a custom setting. Destructive: requires confirm: true, and Claude " +
        "should ask the user first unless the user asked for the change. Returns name, value, " +
        "previous, removed, created, saved. A running game keeps the settings it started with.",
      inputSchema: {
        name: z.string().describe("section/key."),
        value: z.unknown().describe("The new value, or null to remove a custom setting."),
        confirm: z.boolean().optional().describe("Must be true. Confirms the user agreed to change this setting."),
      },
    },
    async (params) => {
      if (params.confirm !== true) {
        return toMcp(
          fail(
            "DESTRUCTIVE_CONFIRM",
            `godot_project_set_setting changes '${params.name}' in project.godot.`,
            "Ask the user, then call again with confirm: true. The change is undoable with godot_editor_undo.",
          ),
        );
      }
      return forward(bridge, "project.set_setting", { name: params.name, value: params.value });
    },
  );

  const binding = z.discriminatedUnion("type", [
    z.object({
      type: z.literal("key"),
      key: z.string().describe("A Godot key name: A, Space, Escape, Left, Enter, F1 ..."),
      physical: z.boolean().optional().describe("Bind the physical key position (default true), or the unicode keycode."),
      modifiers: z.object({ shift: z.boolean().optional(), ctrl: z.boolean().optional(), alt: z.boolean().optional(), meta: z.boolean().optional() }).optional(),
    }),
    z.object({ type: z.literal("mouse_button"), button: z.string().describe("left, right, middle, wheel_up, wheel_down, wheel_left, wheel_right, xbutton1, xbutton2, or an index.") }),
    z.object({ type: z.literal("joypad_button"), button: z.union([z.string(), z.number().int()]).describe("a, b, x, y, back, guide, start, left_stick, right_stick, left_shoulder, right_shoulder, dpad_up/down/left/right, misc1, paddle1..4, touchpad, or an index.") }),
    z.object({
      type: z.literal("joypad_motion"),
      axis: z.union([z.string(), z.number().int()]).describe("left_x, left_y, right_x, right_y, trigger_left, trigger_right, or an index."),
      axis_value: z.number().min(-1).max(1).optional().describe("Direction and threshold, not 0. Default 1."),
    }),
  ]);

  server.registerTool(
    "godot_input_list_actions",
    {
      title: "List input actions",
      description:
        "The project's Input Map: each action with name, builtin (ui_*), deadzone, events (key, " +
        "mouse_button, joypad_button, joypad_motion bindings) and modified. Built-in ui_* actions " +
        "are left out unless include_builtin. Returns actions and count.",
      inputSchema: { include_builtin: z.boolean().optional().describe("Also list Godot's ui_* actions. Default false.") },
    },
    (params) => forward(bridge, "input.list_actions", params),
  );

  server.registerTool(
    "godot_input_set_action",
    {
      title: "Add or rebind an input action",
      description:
        "Creates the action or replaces its bindings (mode replace, default) or adds to them " +
        "(append), and saves project.godot as an editor undo step. Returns the action as " +
        "godot_input_list_actions shows it, plus created and saved. A running game must be " +
        "relaunched to see a new action.",
      inputSchema: {
        name: z.string().describe("Action name, such as jump."),
        events: z.array(binding).min(1).max(32).describe("Bindings."),
        deadzone: z.number().min(0).max(1).optional().describe("Analog deadzone. Default: the action's current, or 0.2."),
        mode: z.enum(["replace", "append"]).optional().describe("Replace the bindings (default) or add to them."),
      },
    },
    (params) => forward(bridge, "input.set_action", params),
  );

  server.registerTool(
    "godot_input_remove_action",
    {
      title: "Remove an input action",
      description:
        "Deletes a custom action from the Input Map and saves project.godot as an editor undo " +
        "step. Built-in ui_* actions cannot be removed, only rebound. Returns name, removed, saved.",
      inputSchema: { name: z.string().describe("Action name.") },
    },
    (params) => forward(bridge, "input.remove_action", params),
  );
}
