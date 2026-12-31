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
  }, async () => {
    // Files saved since the editor's last scan have no entry in the UID
    // cache a game reads; the scan writes it (decision 028).
    try {
      const scan = await bridge.call("editor.scan_sources", { wait_ms: 5000 }, 8000);
      log.info(`source scan before launch: ${JSON.stringify(scan)}`);
    } catch (err) {
      log.warn(`source scan before launch skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
  });
  const server = new McpServer({ name: "claude-godot-mcp", version: "0.1.0" }, { capabilities: { logging: {} } });
  registerAllTools(server, bridge, lsp, runner);
  // Runtime errors and the game's exit go out as MCP log notifications as
  // they happen; what the client shows of them is its choice (decision 023).
  runner.onEvent((event) => {
    const message =
      event.type === "error"
        ? { level: event.error.kind.includes("warning") ? ("warning" as const) : ("error" as const), logger: "godot_run", data: event.error }
        : { level: "info" as const, logger: "godot_run", data: { event: "exit", exit_code: event.exit_code, signal: event.signal, errors_total: event.errors_total } };
    server.server.sendLoggingMessage(message).catch((err: unknown) => {
      log.warn(`log notification failed: ${err instanceof Error ? err.message : String(err)}`);
    });
  });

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
