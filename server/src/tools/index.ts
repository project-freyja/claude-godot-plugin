import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BridgeClient } from "../bridge.js";
import { registerPing } from "./ping.js";

/** Registers every tool. Add new areas here, one file per area under tools/. */
export function registerAllTools(server: McpServer, bridge: BridgeClient): void {
  registerPing(server, bridge);
}
