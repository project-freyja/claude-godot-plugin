import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { BridgeClient } from "../bridge.js";
import { forward } from "./forward.js";

/** editor.* tools: the editor itself rather than the project. */
export function registerEditorTools(server: McpServer, bridge: BridgeClient): void {
  server.registerTool(
    "godot_editor_get_log",
    {
      title: "Get the editor Output log",
      description:
        "Returns the last N lines of the editor's Output panel, which includes print() from " +
        "the editor and from a game run through the editor, plus errors and warnings. " +
        "source says whether the lines came from the Output panel ('editor') or, if that " +
        "could not be read, from the Claude Bridge addon's own log ('bridge').",
      inputSchema: {
        count: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("Lines to return from the end. Default 50."),
        source: z
          .enum(["editor", "bridge"])
          .optional()
          .describe("'editor' for the Output panel (default), 'bridge' for only the addon's log."),
      },
    },
    (params) => forward(bridge, "editor.get_log", params),
  );

  server.registerTool(
    "godot_editor_undo",
    {
      title: "Undo the last editor action",
      description:
        "Undoes the most recent editor action, the same as Ctrl+Z in the editor: the newest " +
        "of the global history (file writes) and the current scene's history (node edits). " +
        "Returns performed (how many steps ran), actions ([{history, action}] with the undone " +
        "action names), has_undo, has_redo and unsaved_scenes. Use it to revert a tool call " +
        "that went wrong, or to check that an edit's undo restores the tree.",
      inputSchema: {
        steps: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("How many actions to undo. Default 1. Stops early when the history runs out."),
      },
    },
    (params) => forward(bridge, "editor.undo", params),
  );

  server.registerTool(
    "godot_editor_redo",
    {
      title: "Redo the last undone editor action",
      description:
        "Redoes the most recently undone editor action, the same as Ctrl+Shift+Z in the " +
        "editor. Returns performed, actions ([{history, action}] with the redone action " +
        "names), has_undo, has_redo and unsaved_scenes.",
      inputSchema: {
        steps: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("How many actions to redo. Default 1. Stops early when the history runs out."),
      },
    },
    (params) => forward(bridge, "editor.redo", params),
  );

  server.registerTool(
    "godot_editor_select_nodes",
    {
      title: "Select nodes in the editor",
      description:
        "Selects nodes in the Scene dock and shows the first in the inspector, so the user sees " +
        "what Claude is talking about. An empty list clears the selection; without paths the " +
        "current selection is reported unchanged. Not an undo step. Returns selected (paths) and " +
        "missing (paths that matched no node).",
      inputSchema: {
        paths: z
          .array(z.string())
          .optional()
          .describe("Node paths relative to the scene root. Omit to only read the selection."),
      },
    },
    (params) => forward(bridge, "editor.select_nodes", params),
  );
}
