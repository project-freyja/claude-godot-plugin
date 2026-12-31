import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { BridgeClient } from "../bridge.js";
import { fail, toMcp, type McpToolResponse } from "../result.js";
import { callBridge, forward } from "./forward.js";

/**
 * Tools answered inside the running game. The editor relays each call to the
 * game's ClaudeRuntime autoload (decision 021); without a game started by
 * godot_run_start they fail with RUNTIME_DISCONNECTED.
 */
export function registerGameTools(server: McpServer, bridge: BridgeClient): void {
  server.registerTool(
    "godot_game_get_tree",
    {
      title: "Get the running game's live node tree",
      description:
        "Returns the node tree of the running game as JSON, from the current scene by default. " +
        "Each node has name, type, path (relative to the current scene), script, groups, " +
        "instance and children. Unlike godot_scene_get_tree this is the live tree: every node " +
        "is listed, including those inside instanced scenes and nodes created at runtime, and " +
        "root \"/root\" shows the tree root with autoloads. With include_properties, each node " +
        "lists the properties that differ from their defaults, as tagged Variants. Needs a game " +
        "started by godot_run_start; a game started from the editor's Play button is not connected.",
      inputSchema: {
        root: z
          .string()
          .optional()
          .describe("NodePath to start from: relative to the current scene ('Player'), or absolute ('/root'). Default: the current scene."),
        depth: z.number().int().min(-1).max(64).optional().describe("Levels below root to include; -1 for all. Default 10."),
        include_properties: z.boolean().optional().describe("Add each node's non-default properties. Default false."),
      },
    },
    (params) => forward(bridge, "game.get_tree", params),
  );

  server.registerTool(
    "godot_game_get_node",
    {
      title: "Get a live node's properties",
      description:
        "Returns every property of one node in the running game, with its current value, " +
        "whether it differs from the default, and the default when it does, as tagged " +
        "Variants. This is the live value, so position, text and the like reflect what the " +
        "game has done since it started. Use only_modified for the changed ones. Needs a game " +
        "started by godot_run_start.",
      inputSchema: {
        path: z.string().describe("NodePath relative to the current scene ('Player', '.'), or absolute ('/root/ClaudeRuntime')."),
        only_modified: z.boolean().optional().describe("Only properties whose value differs from the default. Default false."),
      },
    },
    (params) => forward(bridge, "game.get_node", params),
  );

  server.registerTool(
    "godot_game_capture_screenshot",
    {
      title: "Screenshot the running game",
      description:
        "Captures the running game's root viewport after the next drawn frame, downscaled to " +
        "max_width, and returns it as a PNG image block plus a text block with width, height, " +
        "original_width, original_height, bytes and frame. Needs a game started by " +
        "godot_run_start without headless; a headless game renders nothing.",
      inputSchema: {
        max_width: z.number().int().min(16).max(3840).optional().describe("Downscale so the width is at most this. Default 800."),
      },
    },
    async (params): Promise<McpToolResponse> => {
      const call = await callBridge(bridge, "game.capture_screenshot", params);
      if (!call.ok) return toMcp(call.error);
      const { png_base64, ...meta } = call.result;
      if (typeof png_base64 !== "string" || png_base64 === "") {
        return toMcp(fail("GODOT_ERROR", "The game returned no image data"));
      }
      return {
        content: [
          { type: "text", text: JSON.stringify({ ok: true, ...meta }, null, 2) },
          { type: "image", data: png_base64, mimeType: "image/png" },
        ],
      };
    },
  );
}
