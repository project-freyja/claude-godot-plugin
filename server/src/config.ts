import path from "node:path";

/** Runtime configuration, resolved once at startup from env and argv. */
export interface Config {
  /** Absolute path to the Godot project the editor has open. */
  readonly projectPath: string;
  /** Port the editor bridge listens on (loopback only). */
  readonly bridgePort: number;
  /** File the editor writes its session token to. */
  readonly tokenPath: string;
  /** Port of the editor's GDScript language server (Editor Settings > Network). */
  readonly lspPort: number;
  /** Godot executable for godot_run_start; when unset the editor's own executable is used. */
  readonly godotBinary?: string | undefined;
}

function readArg(argv: readonly string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  if (i === -1) return undefined;
  return argv[i + 1];
}

export function loadConfig(argv: readonly string[] = process.argv.slice(2)): Config {
  const projectPath = path.resolve(
    readArg(argv, "--project") ?? process.env["GODOT_PROJECT_PATH"] ?? process.cwd(),
  );
  const bridgePort = parsePort(readArg(argv, "--port") ?? process.env["GODOT_BRIDGE_PORT"] ?? "6505", "bridge");
  const lspPort = parsePort(readArg(argv, "--lsp-port") ?? process.env["GODOT_LSP_PORT"] ?? "6005", "language server");
  return {
    projectPath,
    bridgePort,
    tokenPath: path.join(projectPath, ".godot", "claude_bridge", "token"),
    lspPort,
    godotBinary: readArg(argv, "--godot") ?? process.env["GODOT_BIN"],
  };
}

function parsePort(raw: string, what: string): number {
  const port = Number.parseInt(raw, 10);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid ${what} port: ${raw}`);
  }
  return port;
}
