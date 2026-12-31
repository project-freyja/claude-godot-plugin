import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { BridgeClient } from "../bridge.js";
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
}
