#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { BridgeClient } from "./bridge.js";
import { loadConfig } from "./config.js";
import { log } from "./log.js";
import { registerAllTools } from "./tools/index.js";

async function main(): Promise<void> {
  const config = loadConfig();
  log.info(`project: ${config.projectPath}, bridge port: ${config.bridgePort}`);

  const bridge = new BridgeClient(config);
  bridge.onNotification((method, params) => {
    log.info(`editor notification ${method}: ${JSON.stringify(params)}`);
  });

  const server = new McpServer({ name: "claude-godot-mcp", version: "0.1.0" });
  registerAllTools(server, bridge);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  log.info("ready on stdio");

  const shutdown = (): void => {
    bridge.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err: unknown) => {
  log.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exit(1);
});
