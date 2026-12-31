import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { BridgeClient } from "../bridge.js";
import { forward } from "./forward.js";

/** node.* tools: one node in the edited scene. */
export function registerNodeTools(server: McpServer, bridge: BridgeClient): void {
  server.registerTool(
    "godot_node_get_properties",
    {
      title: "Get a node's properties",
      description:
        "Returns every editor-visible property of one node in the edited scene, in inspector " +
        "order: name, type, category (the class or script that declares it), source " +
        "(class or script), current value, whether it differs from the default, and the " +
        "default when it does, plus inspector hint and hint_string when set. Values are " +
        "tagged Variants. Use only_modified to see just what the scene file stores.",
      inputSchema: {
        path: z
          .string()
          .describe(
            "NodePath relative to the scene root, such as 'Player' or 'UI/Panel'. " +
              "Use '.' for the scene root.",
          ),
        only_modified: z
          .boolean()
          .optional()
          .describe("Return only properties whose value differs from the default. Default false."),
      },
    },
    (params) => forward(bridge, "node.get_properties", params),
  );
}
