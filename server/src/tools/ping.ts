import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BridgeClient } from "../bridge.js";
import { forward } from "./forward.js";

/** Phase 0 smoke test: proves the whole chain from Claude to the editor. */
export function registerPing(server: McpServer, bridge: BridgeClient): void {
  server.registerTool(
    "godot_ping",
    {
      title: "Ping the Godot editor",
      description:
        "Round-trips a request to the Godot editor bridge and returns the Godot version, " +
        "project name and bridge uptime. Use it to check the connection before other tools.",
      inputSchema: {},
    },
    () => forward(bridge, "system.ping", {}, (editor) => ({ editor })),
  );
}
