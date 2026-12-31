import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { BridgeClient } from "../bridge.js";
import type { LspClient } from "../lsp.js";
import { fail, ok, toMcp, type McpToolResponse } from "../result.js";
import { callBridge, forward } from "./forward.js";
import { diagnoseFile, summarize } from "./script.js";

/** node.* tools: one node in the edited scene. */
export function registerNodeTools(server: McpServer, bridge: BridgeClient, lsp: LspClient): void {
  const projectPath = lsp.config.projectPath;

  /** Diagnostics for a .gd file the editor just changed, read back through the bridge. */
  async function diagnoseScript(resPath: string, text?: string): Promise<Record<string, unknown>> {
    let source = text;
    if (source === undefined) {
      const read = await callBridge(bridge, "script.read", { path: resPath });
      if (!read.ok) return { available: false, ...read.error };
      source = String(read.result["text"] ?? "");
    }
    const checked = await diagnoseFile(lsp, projectPath, resPath, source);
    return checked.ok ? { available: true, ...summarize(checked.diagnostics, true) } : { available: false, ...checked.error };
  }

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

  server.registerTool(
    "godot_node_list_signals",
    {
      title: "List a node's signals and connections",
      description:
        "Returns the signals a node can emit (name, typed args, and the class or script that " +
        "declares each), the connections stored in the scene from this node's signals " +
        "(connections) and into this node's methods from other nodes (incoming). Each " +
        "connection has signal, source, target, method, binds and the deferred/one_shot flags.",
      inputSchema: {
        path: nodePath("The node"),
        include_internal: z
          .boolean()
          .optional()
          .describe("Also list non-persistent connections made by the editor itself. Default false."),
      },
    },
    (params) => forward(bridge, "node.list_signals", params),
  );

  server.registerTool(
    "godot_node_connect_signal",
    {
      title: "Connect a signal",
      description:
        "Connects a signal of one node to a method on another node, stored in the scene file, " +
        "as one undo step. method defaults to the editor's convention _on_<node>_<signal>. " +
        "If the target lacks the method, the call fails unless create_method is true, in which " +
        "case a typed stub is appended to the target's script in the same undo step and the " +
        "script's diagnostics are returned. Returns the connection as made.",
      inputSchema: {
        path: nodePath("The node that emits the signal"),
        signal: z.string().describe("Signal name, such as 'pressed' or 'body_entered'."),
        target: nodePath("The node whose method is called"),
        method: z.string().optional().describe("Method on the target. Default: _on_<source_snake_case>_<signal>."),
        binds: z.array(z.unknown()).optional().describe("Extra arguments appended to every call."),
        deferred: z.boolean().optional().describe("CONNECT_DEFERRED. Default false."),
        one_shot: z.boolean().optional().describe("CONNECT_ONE_SHOT. Default false."),
        create_method: z
          .boolean()
          .optional()
          .describe("Append a stub for a missing method to the target's .gd script. Default false."),
      },
    },
    async (params): Promise<McpToolResponse> => {
      const made = await callBridge(bridge, "node.connect_signal", params);
      if (!made.ok) return toMcp(made.error);
      if (made.result["method_created"] === true && typeof made.result["script"] === "string") {
        return toMcp(ok({ ...made.result, diagnostics: await diagnoseScript(made.result["script"]) }));
      }
      return toMcp(ok(made.result));
    },
  );

  server.registerTool(
    "godot_node_attach_script",
    {
      title: "Attach, create or detach a node's script",
      description:
        "Attaches a .gd script to a node as one undo step. If the file does not exist it is " +
        "created first, from text or from a minimal template extending the node's class, in " +
        "the same undo step, and its diagnostics are returned. detach: true removes the node's " +
        "script instead. Returns path, script, created, changed and previous_script.",
      inputSchema: {
        path: nodePath("The node"),
        script: z.string().optional().describe("Script file, res:// or project-relative, ending in .gd. Required unless detach."),
        text: z.string().optional().describe("Content for a new script. Default: extends <Class> with an empty _ready()."),
        detach: z.boolean().optional().describe("Remove the node's script instead. Default false."),
      },
    },
    async (params): Promise<McpToolResponse> => {
      if (params.detach !== true && !params.script) {
        return toMcp(fail("INVALID_PATH", "script is required unless detach is true."));
      }
      const made = await callBridge(bridge, "node.attach_script", params);
      if (!made.ok) return toMcp(made.error);
      if (made.result["created"] === true && typeof made.result["script"] === "string") {
        const { text, ...rest } = made.result;
        const diagnostics = await diagnoseScript(made.result["script"], typeof text === "string" ? text : undefined);
        return toMcp(ok({ ...rest, diagnostics }));
      }
      return toMcp(ok(made.result));
    },
  );
}
