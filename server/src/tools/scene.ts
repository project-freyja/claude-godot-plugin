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

  server.registerTool(
    "godot_scene_open",
    {
      title: "Open a scene in the editor",
      description:
        "Opens a .tscn or .scn file in an editor tab and makes it the current scene, the one " +
        "the other scene and node tools operate on. A scene that is already open is brought " +
        "to the front. Returns path, already_open, the root node's name and type, and every " +
        "open scene. Opening is not a project change, so it is not an undo step.",
      inputSchema: {
        path: z
          .string()
          .describe("The scene file, as res://scenes/main.tscn or scenes/main.tscn."),
      },
    },
    (params) => forward(bridge, "scene.open", params),
  );

  server.registerTool(
    "godot_scene_save",
    {
      title: "Save a scene to disk",
      description:
        "Saves the current scene with the editor's own save, or a named open scene (which " +
        "becomes the current one first), or every open scene with all: true. Returns path, " +
        "saved, was_unsaved and the scenes that still have unsaved changes. Saving writes the " +
        ".tscn as the editor would and is not an undo step; the edits it saves stay undoable.",
      inputSchema: {
        path: z
          .string()
          .optional()
          .describe("An open scene to save. Default: the current scene."),
        all: z.boolean().optional().describe("Save every open scene instead. Default false."),
      },
    },
    (params) => forward(bridge, "scene.save", params),
  );

  server.registerTool(
    "godot_scene_create",
    {
      title: "Create a new scene file",
      description:
        "Creates a new .tscn with a single root node and, by default, opens it as the current " +
        "scene so the node tools can build it up. Refuses to overwrite an existing file. Not an " +
        "undo step, like saving a new scene from the editor; the nodes added afterwards are. " +
        "Returns path, root {name, type}, opened and current.",
      inputSchema: {
        path: z.string().describe("The new scene file, as res://scenes/enemy.tscn or scenes/enemy.tscn. Folders are created."),
        root_type: z.string().optional().describe("Root node class. Default Node2D."),
        root_name: z.string().optional().describe("Root node name. Default: the file name in PascalCase."),
        open: z.boolean().optional().describe("Open it in the editor and make it current. Default true."),
      },
    },
    (params) => forward(bridge, "scene.create", params),
  );

  server.registerTool(
    "godot_scene_instantiate",
    {
      title: "Instance a scene under a node",
      description:
        "Instances a saved .tscn under a parent in the edited scene, as one undo step. Optional " +
        "name, properties applied to the instance root (position, for example) and index among " +
        "siblings. Returns the instance's path, name, type, parent, index and child count. Nodes " +
        "inside the instance belong to it and are counted, not editable here.",
      inputSchema: {
        scene: z.string().describe("The scene file to instance, res:// or project-relative."),
        parent: z.string().optional().describe("Parent node path. Default: the scene root."),
        name: z.string().optional().describe("Name for the instance. Default: the scene's root name."),
        properties: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("Properties to set on the instance root, same encoding as godot_node_set_property."),
        index: z.number().int().min(0).optional().describe("Position among the parent's children. Default: last."),
      },
    },
    (params) => forward(bridge, "scene.instantiate", params),
  );

  server.registerTool(
    "godot_scene_close",
    {
      title: "Close a scene tab",
      description:
        "Closes an open scene in the editor, the current one by default. A scene with unsaved " +
        "changes is refused unless discard_changes is true, in which case it is reloaded from disk " +
        "first; prefer godot_scene_save. Returns path, closed, discarded, current and the open scenes.",
      inputSchema: {
        path: z.string().optional().describe("An open scene to close. Default: the current scene."),
        discard_changes: z.boolean().optional().describe("Drop unsaved changes instead of refusing. Default false."),
      },
    },
    (params) => forward(bridge, "scene.close", params),
  );
}
