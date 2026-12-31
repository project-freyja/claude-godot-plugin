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

  const inputEvent = z.discriminatedUnion("type", [
    z.object({
      type: z.literal("action"),
      action: z.string().describe("An Input Map action, such as ui_right or jump."),
      pressed: z.boolean().optional().describe("true: press and hold until released later; false: release. Omit for a tap."),
      frames: z.number().int().min(0).max(600).optional().describe("Frames a tap is held. Default 6."),
      strength: z.number().min(0).max(1).optional().describe("Analog strength for the press. Default 1."),
    }),
    z.object({
      type: z.literal("key"),
      key: z.string().describe("A Godot key name: A, Space, Escape, Left, Enter, F1 ..."),
      pressed: z.boolean().optional(),
      frames: z.number().int().min(0).max(600).optional(),
      modifiers: z.object({ shift: z.boolean().optional(), ctrl: z.boolean().optional(), alt: z.boolean().optional(), meta: z.boolean().optional() }).optional(),
    }),
    z.object({
      type: z.literal("mouse_button"),
      button: z.enum(["left", "right", "middle", "wheel_up", "wheel_down", "wheel_left", "wheel_right", "xbutton1", "xbutton2"]).optional().describe("Default left."),
      position: z.tuple([z.number(), z.number()]).describe("Viewport position [x, y]."),
      pressed: z.boolean().optional(),
      frames: z.number().int().min(0).max(600).optional(),
    }),
    z.object({
      type: z.literal("mouse_motion"),
      position: z.tuple([z.number(), z.number()]).describe("Viewport position [x, y]."),
      relative: z.tuple([z.number(), z.number()]).optional().describe("Movement since the last motion. Default [0, 0]."),
    }),
    z.object({
      type: z.literal("wait"),
      frames: z.number().int().min(0).max(600).describe("Idle this many process frames before the next event."),
    }),
  ]);

  server.registerTool(
    "godot_game_send_input",
    {
      title: "Send input to the running game",
      description:
        "Feeds input events to the running game in order, through Godot's Input singleton, so " +
        "action state, _input and _unhandled_input all see them as from a device. An action, " +
        "key or mouse button event without pressed is a tap: press, hold for frames process " +
        "frames (default 6), release. pressed: true holds it until a later event or call releases " +
        "it with pressed: false, so keys can overlap. wait idles between events. The call " +
        "returns after the last event has had a frame: events, frames, frame_start, frame_end, " +
        "paused. Input to a paused game is seen only by nodes that process while paused.",
      inputSchema: {
        events: z.array(inputEvent).min(1).max(64).describe("Events in order."),
      },
    },
    (params) => forward(bridge, "game.send_input", params),
  );

  server.registerTool(
    "godot_game_pause",
    {
      title: "Pause or resume the running game",
      description:
        "Sets the scene tree's paused flag. Paused nodes stop processing and physics; the " +
        "bridge keeps answering, so the tree, properties and screenshots can be read mid-frame. " +
        "Returns paused, was_paused and frame.",
      inputSchema: {
        paused: z.boolean().optional().describe("true to pause (default), false to resume."),
      },
    },
    (params) => forward(bridge, "game.pause", params),
  );

  server.registerTool(
    "godot_game_step",
    {
      title: "Advance the paused game by N frames",
      description:
        "Runs the game for frames process frames and pauses it again; a running game is paused " +
        "first, so the call always ends paused. Combine with godot_game_send_input using " +
        "pressed: true to hold an input through the step. Returns frames, was_paused, paused, " +
        "frame_start and frame_end.",
      inputSchema: {
        frames: z.number().int().min(1).max(600).optional().describe("Process frames to run. Default 1."),
      },
    },
    (params) => forward(bridge, "game.step", params),
  );

  server.registerTool(
    "godot_game_set_property",
    {
      title: "Set properties on a live node",
      description:
        "Sets one or more properties on a node in the running game, with the same value " +
        "coercion as godot_node_set_property (tagged Variants, [x, y] vectors, color strings), " +
        "all or nothing. A debugging poke: the game changes now, the scene file does not, and " +
        "there is no undo. Returns path, set (the values now held), previous and frame.",
      inputSchema: {
        path: z.string().describe("NodePath relative to the current scene, or absolute."),
        properties: z.record(z.string(), z.unknown()).describe("Property name to new value."),
      },
    },
    (params) => forward(bridge, "game.set_property", params),
  );

  server.registerTool(
    "godot_game_call_method",
    {
      title: "Call a method on a live node",
      description:
        "Calls a method of a node in the running game with the given arguments (tagged Variants " +
        "decode) and returns the encoded result and its type; a coroutine is awaited. Any method " +
        "of the class or script, so this can also drive game logic (start_wave, take_damage) or " +
        "free nodes. Returns path, method, result, result_type, frame_start, frame_end.",
      inputSchema: {
        path: z.string().describe("NodePath relative to the current scene, or absolute."),
        method: z.string().describe("Method name."),
        args: z.array(z.unknown()).optional().describe("Arguments in order. Default none."),
      },
    },
    (params) => forward(bridge, "game.call_method", params),
  );
}
