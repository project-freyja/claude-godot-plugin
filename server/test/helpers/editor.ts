import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { access } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, "..", "..", "..");
export const sandboxPath = path.join(repoRoot, "sandbox");
export const serverEntry = path.join(repoRoot, "server", "dist", "index.js");
export const bridgePort = Number.parseInt(process.env["GODOT_BRIDGE_PORT"] ?? "6505", 10);
export const godotBinary = process.env["GODOT_BIN"] ?? "/Applications/Godot.app/Contents/MacOS/Godot";

const tokenPath = path.join(sandboxPath, ".godot", "claude_bridge", "token");

export interface EditorHandle {
  /** True when the tests started a headless editor rather than reusing one. */
  readonly spawned: boolean;
  stop(): Promise<void>;
}

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Makes sure an editor with the bridge is serving the sandbox. Reuses one
 * that is already listening (the developer's open editor); otherwise
 * launches a headless editor with the main scene open and waits for the
 * bridge. Returns null when no Godot binary is available.
 */
export async function ensureEditor(): Promise<EditorHandle | null> {
  if ((await portOpen(bridgePort)) && (await fileExists(tokenPath))) {
    return { spawned: false, stop: async () => {} };
  }
  if (!existsSync(godotBinary)) return null;

  const child: ChildProcess = spawn(
    godotBinary,
    ["--headless", "--editor", "--path", sandboxPath, "res://scenes/main.tscn"],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  child.stdout?.on("data", (d: Buffer) => (output += d.toString()));
  child.stderr?.on("data", (d: Buffer) => (output += d.toString()));

  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Godot exited early (${child.exitCode}):\n${output}`);
    if ((await portOpen(bridgePort)) && (await fileExists(tokenPath))) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!(await portOpen(bridgePort))) {
    child.kill("SIGKILL");
    throw new Error(`Bridge never listened on ${bridgePort}:\n${output}`);
  }
  // The bridge listens before the editor finishes restoring the scene.
  await new Promise((r) => setTimeout(r, 1_500));

  return {
    spawned: true,
    stop: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", () => resolve());
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 5_000).unref();
      }),
  };
}
