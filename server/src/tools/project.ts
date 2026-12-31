import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BridgeClient } from "../bridge.js";
import { forward } from "./forward.js";

/** project.* tools: read-only views of ProjectSettings. */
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
}
