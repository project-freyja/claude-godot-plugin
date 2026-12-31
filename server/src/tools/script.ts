import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { BridgeClient } from "../bridge.js";
import { forward } from "./forward.js";

/** script.* tools: source files in the project. */
export function registerScriptTools(server: McpServer, bridge: BridgeClient): void {
  server.registerTool(
    "godot_script_read",
    {
      title: "Read a script or text file",
      description:
        "Returns the text of a file inside the project: .gd scripts, and also .tscn, .tres, " +
        ".gdshader, .json or any other text file. Reports size_bytes, line_count and the " +
        "editor's resource type. Paths outside res:// are refused with INVALID_PATH.",
      inputSchema: {
        path: z
          .string()
          .describe("File path, res:// or relative to the project root, such as 'scripts/main.gd'. uid:// is accepted."),
        max_bytes: z
          .number()
          .int()
          .min(1)
          .max(4 * 1024 * 1024)
          .optional()
          .describe("Read at most this many bytes; truncated is true when the file is larger. Default 262144."),
      },
    },
    (params) => forward(bridge, "script.read", params),
  );

  server.registerTool(
    "godot_script_search",
    {
      title: "Search project files with a regex",
      description:
        "Searches text files under res:// line by line with a PCRE2 regular expression and " +
        "returns path, 1-based line number and the line text for each match, with optional " +
        "context lines. Defaults to .gd files; set glob to search scenes, resources or " +
        "shaders. total and truncated say whether more matched than were returned.",
      inputSchema: {
        pattern: z.string().describe("Regular expression (PCRE2). Example: 'func _ready\\('."),
        path: z
          .string()
          .optional()
          .describe("Directory to search, res:// or relative to the project root. Default: the root."),
        glob: z
          .string()
          .optional()
          .describe("Wildcard on the project-relative path; * crosses folders. Default '*.gd'. Use '*' for all text files."),
        case_sensitive: z.boolean().optional().describe("Default true."),
        context: z
          .number()
          .int()
          .min(0)
          .max(5)
          .optional()
          .describe("Lines of context before and after each match. Default 0."),
        max_results: z
          .number()
          .int()
          .min(1)
          .max(2000)
          .optional()
          .describe("Maximum matches to return. Default 200."),
      },
    },
    (params) => forward(bridge, "script.search", params),
  );
}
