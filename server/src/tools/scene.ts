import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { BridgeClient } from "../bridge.js";
import { forward } from "./forward.js";

/** scene.* tools: the scene currently edited in the editor. */
export function registerSceneTools(server: McpServer, bridge: BridgeClient): void {
  server.registerTool(
    "godot_scene_list_open",
    {
      title: "List open scenes",
      description:
        "Returns the res:// paths of every scene open in an editor tab and which one is " +
        "current. Other scene tools operate on the current scene.",
      inputSchema: {},
    },
    () => forward(bridge, "scene.list_open"),
  );

  server.registerTool(
    "godot_scene_get_tree",
    {
      title: "Get the edited scene's node tree",
      description:
        "Returns the node tree of the scene currently edited in the editor as JSON. Each node " +
        "has name, type, path (relative to the scene root), script, groups, instance (for " +
        "instanced sub-scenes) and children. Nodes inside instanced sub-scenes are counted, " +
        "not listed. With include_properties, each node also lists the editor-visible " +
        "properties whose value differs from the default, which is what the .tscn stores. " +
        "Vectors, colors and other non-JSON values are tagged objects with a \"$type\" key.",
      inputSchema: {
        root: z
          .string()
          .optional()
          .describe(
            "NodePath relative to the scene root to start from, such as 'Player' or 'UI/Panel'. " +
              "Default: the scene root.",
          ),
        depth: z
          .number()
          .int()
          .min(-1)
          .max(64)
          .optional()
          .describe(
            "Levels of children to include below the start node. 0 lists only that node and " +
              "reports child_count; -1 means unlimited. Default 10.",
          ),
        include_properties: z
          .boolean()
          .optional()
          .describe("Include each node's non-default properties. Default false."),
      },
    },
    (params) => forward(bridge, "scene.get_tree", params),
  );
}
