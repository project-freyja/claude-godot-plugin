import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { BridgeClient } from "../bridge.js";
import { fail, toMcp } from "../result.js";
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

  const nodePath = (what: string) =>
    z.string().describe(`${what}, as a NodePath relative to the scene root, such as 'Player' or 'UI/Panel'. '.' is the root.`);
  const properties = z
    .record(z.string(), z.unknown())
    .optional()
    .describe(
      "Property name to value. Vectors, colors and other non-JSON values are tagged objects " +
        "such as {\"$type\": \"Vector2\", \"x\": 1, \"y\": 2}; short number arrays ([x, y], " +
        "[r, g, b, a]) and html color strings are accepted too. Resources: " +
        "{\"$type\": \"Resource\", \"path\": \"res://...\"}.",
    );

  server.registerTool(
    "godot_node_create",
    {
      title: "Create a node",
      description:
        "Adds a node of a built-in class under a parent in the edited scene, as one undo step. " +
        "Optional name (made unique among siblings if taken; renamed says so), properties set " +
        "before it is added, and index for its position among siblings. Returns the new node's " +
        "path, name, type, parent and index. The scene is marked unsaved; save with " +
        "godot_scene_save.",
      inputSchema: {
        type: z.string().describe("Built-in node class, such as Node2D, Sprite2D, Label, CharacterBody2D."),
        parent: nodePath("Parent node").optional().describe("Parent node path. Default: the scene root."),
        name: z.string().optional().describe("Node name. Default: the class name."),
        properties,
        index: z.number().int().min(0).optional().describe("Position among the parent's children. Default: last."),
      },
    },
    (params) => forward(bridge, "node.create", params),
  );

  server.registerTool(
    "godot_node_set_property",
    {
      title: "Set node properties",
      description:
        "Sets one or more properties of a node in the edited scene as one undo step. Every value " +
        "is checked against the property's type before anything is applied, so a bad value " +
        "changes nothing and the error names the type expected. 'name' renames the node; " +
        "'script' is refused (use godot_node_attach_script). Returns set (the values as the " +
        "node now reports them) and previous.",
      inputSchema: {
        path: nodePath("The node"),
        properties: z
          .record(z.string(), z.unknown())
          .describe(
            "Property name to value. Vectors, colors and other non-JSON values are tagged objects " +
              "such as {\"$type\": \"Vector2\", \"x\": 1, \"y\": 2}; short number arrays and html " +
              "color strings are accepted too. Call godot_node_get_properties to see names and types.",
          ),
      },
    },
    (params) => forward(bridge, "node.set_property", params),
  );

  server.registerTool(
    "godot_node_move",
    {
      title: "Move a node",
      description:
        "Reparents a node, reorders it among its siblings, or both, as one undo step. The node " +
        "keeps its global transform by default and stays owned by the scene. Fails when the " +
        "new parent already has a child of the same name (rename first) or is inside the node. " +
        "Returns the node's new path and index and the previous ones.",
      inputSchema: {
        path: nodePath("The node to move"),
        new_parent: nodePath("The new parent").optional().describe("New parent path. Omit to only reorder."),
        index: z.number().int().min(0).optional().describe("Position among the (new) parent's children. Default: last when reparenting."),
        keep_global_transform: z
          .boolean()
          .optional()
          .describe("Keep the node where it is on screen when reparenting (default true); false keeps its local transform."),
      },
    },
    (params) => forward(bridge, "node.move", params),
  );

  server.registerTool(
    "godot_node_delete",
    {
      title: "Delete a node",
      description:
        "Removes a node and all its children from the edited scene, as one undo step. " +
        "Destructive: requires confirm: true, and Claude should ask the user first unless the " +
        "user asked for the deletion. Undo (godot_editor_undo or Ctrl+Z) puts the subtree back " +
        "at the same place. Returns path, type and the number of descendants removed.",
      inputSchema: {
        path: nodePath("The node to delete"),
        confirm: z.boolean().optional().describe("Must be true. Confirms the user agreed to delete this node."),
      },
    },
    async (params) => {
      if (params.confirm !== true) {
        return toMcp(
          fail(
            "DESTRUCTIVE_CONFIRM",
            `godot_node_delete removes '${params.path}' and everything under it.`,
            "Ask the user, then call again with confirm: true. The deletion is undoable with godot_editor_undo.",
          ),
        );
      }
      return forward(bridge, "node.delete", { path: params.path });
    },
  );
}
