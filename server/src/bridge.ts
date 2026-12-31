import { readFile } from "node:fs/promises";
import WebSocket from "ws";
import type { Config } from "./config.js";
import { log } from "./log.js";
import { fail, isErrorCode, type ToolError } from "./result.js";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params?: unknown;
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: unknown;
}

interface Pending {
  resolve(value: unknown): void;
  reject(reason: BridgeError): void;
  timer: NodeJS.Timeout;
}

/** Thrown by BridgeClient.call; carries a ToolError ready to return. */
export class BridgeError extends Error {
  constructor(readonly toolError: ToolError) {
    super(toolError.message);
    this.name = "BridgeError";
  }
}

export type NotificationHandler = (method: string, params: unknown) => void;

/**
 * One WebSocket connection to the editor bridge, with JSON-RPC 2.0 framing,
 * a token handshake, and lazy reconnect on the next call.
 */
export class BridgeClient {
  private ws: WebSocket | null = null;
  private connecting: Promise<void> | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly notificationHandlers: NotificationHandler[] = [];

  constructor(private readonly config: Config) {}

  onNotification(handler: NotificationHandler): void {
    this.notificationHandlers.push(handler);
  }

  get isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  /** Call a method on the editor. Connects first if needed. */
  async call(method: string, params: unknown = {}, timeoutMs = 10_000): Promise<unknown> {
    await this.ensureConnected();
    const ws = this.ws;
    if (ws === null || ws.readyState !== WebSocket.OPEN) {
      throw new BridgeError(disconnected("Bridge closed before the request could be sent."));
    }
    const id = this.nextId++;
    const request: JsonRpcRequest = { jsonrpc: "2.0", id, method, params };
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new BridgeError(fail("TIMEOUT", `${method} did not answer within ${timeoutMs} ms.`)));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify(request));
    });
  }

  close(): void {
    this.ws?.close();
    this.ws = null;
  }

  private async ensureConnected(): Promise<void> {
    if (this.isConnected) return;
    if (this.connecting !== null) return this.connecting;
    this.connecting = this.connect().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async readToken(): Promise<string | null> {
    try {
      return (await readFile(this.config.tokenPath, "utf8")).trim();
    } catch {
      return null;
    }
  }

  private async connect(): Promise<void> {
    const token = await this.readToken();
    if (token === null) {
      throw new BridgeError(
        disconnected(
          `No session token at ${this.config.tokenPath}.`,
          "Open the project in the Godot editor with the Claude Bridge addon enabled, or pass --project <path>.",
        ),
      );
    }
    const url = `ws://127.0.0.1:${this.config.bridgePort}/`;
    const ws = await new Promise<WebSocket>((resolve, reject) => {
      const socket = new WebSocket(url);
      socket.once("open", () => resolve(socket));
      socket.once("error", (err: Error) =>
        reject(
          new BridgeError(
            disconnected(
              `Could not reach the editor bridge at ${url}: ${err.message}`,
              "Is the Godot editor open with the Claude Bridge addon enabled?",
            ),
          ),
        ),
      );
    });
    this.attach(ws);
    this.ws = ws;

    const hello = await this.call(
      "session.hello",
      { token, role: "server", client: "claude-godot-mcp/0.1.0" },
      5_000,
    );
    log.info(`connected to editor bridge: ${JSON.stringify(hello)}`);
  }

  private attach(ws: WebSocket): void {
    ws.on("message", (data: WebSocket.RawData) => this.onMessage(data.toString()));
    ws.on("close", () => {
      if (this.ws === ws) this.ws = null;
      this.rejectAll(disconnected("Editor bridge connection closed."));
    });
    ws.on("error", (err: Error) => log.warn(`bridge socket error: ${err.message}`));
  }

  private onMessage(raw: string): void {
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      log.warn(`bridge sent non-JSON: ${raw.slice(0, 200)}`);
      return;
    }
    if (!isObject(msg)) return;

    if (typeof msg["id"] === "number") {
      const res = msg as unknown as JsonRpcResponse;
      const p = this.pending.get(res.id);
      if (p === undefined) return;
      this.pending.delete(res.id);
      clearTimeout(p.timer);
      if (res.error !== undefined) {
        p.reject(new BridgeError(toolErrorFrom(res.error)));
      } else {
        p.resolve(res.result);
      }
      return;
    }

    if (typeof msg["method"] === "string") {
      const note = msg as unknown as JsonRpcNotification;
      for (const h of this.notificationHandlers) h(note.method, note.params);
    }
  }

  private rejectAll(error: ToolError): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new BridgeError(error));
    }
    this.pending.clear();
  }
}

/**
 * The editor tags application errors with `data.code` (a docs/TOOLS.md code)
 * and an optional `data.hint`. Anything else is a generic GODOT_ERROR.
 */
function toolErrorFrom(error: JsonRpcResponse["error"] & object): ToolError {
  const data = isObject(error.data) ? error.data : {};
  const code = isErrorCode(data["code"]) ? data["code"] : "GODOT_ERROR";
  const hint = typeof data["hint"] === "string" && data["hint"] !== "" ? data["hint"] : undefined;
  return fail(code, error.message, hint);
}

function disconnected(message: string, hint?: string): ToolError {
  return fail("BRIDGE_DISCONNECTED", message, hint);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}
