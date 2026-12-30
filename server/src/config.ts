import path from "node:path";

/** Runtime configuration, resolved once at startup from env and argv. */
export interface Config {
  /** Absolute path to the Godot project the editor has open. */
  readonly projectPath: string;
  /** Port the editor bridge listens on (loopback only). */
  readonly bridgePort: number;
  /** File the editor writes its session token to. */
  readonly tokenPath: string;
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
  const portRaw = readArg(argv, "--port") ?? process.env["GODOT_BRIDGE_PORT"] ?? "6505";
  const bridgePort = Number.parseInt(portRaw, 10);
  if (!Number.isInteger(bridgePort) || bridgePort <= 0 || bridgePort > 65535) {
    throw new Error(`Invalid bridge port: ${portRaw}`);
  }
  return {
    projectPath,
    bridgePort,
    tokenPath: path.join(projectPath, ".godot", "claude_bridge", "token"),
  };
}
