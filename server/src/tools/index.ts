import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BridgeClient } from "../bridge.js";
import type { LspClient } from "../lsp.js";
import type { GameRunner } from "../run.js";
import { registerEditorTools } from "./editor.js";
import { registerGameTools } from "./game.js";
import { registerNodeTools } from "./node.js";
import { registerPing } from "./ping.js";
import { registerProjectTools } from "./project.js";
import { registerResourceTools } from "./resource.js";
import { registerRunTools } from "./run.js";
import { registerSceneTools } from "./scene.js";
import { registerScriptTools } from "./script.js";

/** Registers every tool. Add new areas here, one file per area under tools/. */
export function registerAllTools(server: McpServer, bridge: BridgeClient, lsp: LspClient, runner: GameRunner): void {
  registerPing(server, bridge);
  registerProjectTools(server, bridge);
  registerResourceTools(server, bridge);
  registerSceneTools(server, bridge);
  registerNodeTools(server, bridge, lsp);
  registerScriptTools(server, bridge, lsp);
  registerEditorTools(server, bridge);
  registerRunTools(server, runner);
  registerGameTools(server, bridge);
}
