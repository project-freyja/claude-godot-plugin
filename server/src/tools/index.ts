import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BridgeClient } from "../bridge.js";
import { registerEditorTools } from "./editor.js";
import { registerNodeTools } from "./node.js";
import { registerPing } from "./ping.js";
import { registerProjectTools } from "./project.js";
import { registerSceneTools } from "./scene.js";
import { registerScriptTools } from "./script.js";

/** Registers every tool. Add new areas here, one file per area under tools/. */
export function registerAllTools(server: McpServer, bridge: BridgeClient): void {
  registerPing(server, bridge);
  registerProjectTools(server, bridge);
  registerSceneTools(server, bridge);
  registerNodeTools(server, bridge);
  registerScriptTools(server, bridge);
  registerEditorTools(server, bridge);
}
