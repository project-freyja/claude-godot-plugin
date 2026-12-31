#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { BridgeClient, BridgeError } from "./bridge.js";
import { loadConfig } from "./config.js";
import { log } from "./log.js";
import { LspClient } from "./lsp.js";
import { fail } from "./result.js";
import { GameRunner } from "./run.js";
import { registerAllTools } from "./tools/index.js";

async function main(): Promise<void> {
  const config = loadConfig();
  log.info(`project: ${config.projectPath}, bridge port: ${config.bridgePort}`);

  const bridge = new BridgeClient(config);
  bridge.onNotification((method, params) => {
    log.info(`editor notification ${method}: ${JSON.stringify(params)}`);
  });

  const lsp = new LspClient(config);
  const runner = new GameRunner(config, async () => {
    if (config.godotBinary !== undefined) return config.godotBinary;
    try {
      const info = await bridge.call("system.ping");
      const exe = (info as { executable_path?: unknown }).executable_path;
      if (typeof exe === "string" && exe !== "") return exe;
      return fail("GODOT_ERROR", "The editor did not report its executable path", "Set GODOT_BIN or pass --godot <path> to the server.");
    } catch (err) {
      return err instanceof BridgeError
        ? fail(err.toolError.code, err.toolError.message, "The game is launched with the editor's own executable. Open the editor, or set GODOT_BIN / --godot <path>.")
        : fail("GODOT_ERROR", err instanceof Error ? err.message : String(err));
    }
  }, async () => {
    try {
      const status = await bridge.call("runtime.status", {}, 3000);
      return (status as { connected?: unknown }).connected === true;
    } catch {
      return null;
    }
  });
  const server = new McpServer({ name: "claude-godot-mcp", version: "0.1.0" });
  registerAllTools(server, bridge, lsp, runner);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  log.info("ready on stdio");

  const shutdown = (): void => {
    runner.dispose();
    bridge.close();
    lsp.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.on("exit", () => runner.dispose());
  // The client went away: stop the game with us.
  transport.onclose = shutdown;
}

main().catch((err: unknown) => {
  log.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exit(1);
});
