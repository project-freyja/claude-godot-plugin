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
}
