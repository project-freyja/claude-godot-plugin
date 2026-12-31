import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { sandboxPath, serverEntry } from "./editor.js";

export type Json = Record<string, unknown>;

export interface ToolCall {
  readonly isError: boolean;
  readonly body: Json;
}

/** The built server over stdio, as Claude Code would run it. */
export async function startServer(): Promise<Client> {
  // The server's stderr is noise unless debugging; piped output must be drained
  // or the child blocks once the pipe fills. GODOT_MCP_DEBUG_LSP=1 shows it all.
  const debug = process.env["GODOT_MCP_DEBUG_LSP"] === "1";
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverEntry, "--project", sandboxPath],
    env,
    stderr: debug ? "inherit" : "pipe",
  });
  transport.stderr?.on("data", () => undefined);
  const client = new Client({ name: "integration-tests", version: "0.0.0" });
  await client.connect(transport);
  return client;
}

/** Calls a tool and parses the single JSON text block every tool returns. */
export async function callTool(client: Client, name: string, args: Json = {}): Promise<ToolCall> {
  // GODOT_MCP_TRACE=1 prints every call before it is made, to find a hang.
  if (process.env["GODOT_MCP_TRACE"] === "1") console.error(`>> ${name} ${JSON.stringify(args)}`);
  const res = await client.callTool({ name, arguments: args });
  if (process.env["GODOT_MCP_TRACE"] === "1") console.error(`<< ${name} ${res.isError === true ? "error" : "ok"}`);
  const content = res.content as Array<{ type: string; text?: string }>;
  const text = content[0]?.text;
  if (content.length !== 1 || text === undefined) {
    throw new Error(`${name}: expected one text block, got ${JSON.stringify(res.content)}`);
  }
  return { isError: res.isError === true, body: JSON.parse(text) as Json };
}

export function isRecord(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function asRecord(v: unknown, what: string): Json {
  if (!isRecord(v)) throw new Error(`${what}: expected an object, got ${JSON.stringify(v)}`);
  return v;
}

export function asArray(v: unknown, what: string): unknown[] {
  if (!Array.isArray(v)) throw new Error(`${what}: expected an array, got ${JSON.stringify(v)}`);
  return v;
}
