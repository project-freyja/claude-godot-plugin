import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import type { Config } from "../../src/config.js";

export interface RpcRequest {
  id: number;
  method: string;
  params: unknown;
}

/** What the fake editor answers for a method: a result, or a JSON-RPC error. */
export type Responder = (
  req: RpcRequest,
) => { result: unknown } | { error: { code: number; message: string; data?: unknown } } | "ignore";

/**
 * An in-process stand-in for the editor bridge: a WebSocket server on a
 * random loopback port that checks the session.hello token and routes
 * everything else to a responder. Writes the token file where the real
 * editor would, under a temporary project directory.
 */
export class FakeBridge {
  readonly token = "fake-token-123";
  readonly received: RpcRequest[] = [];
  private wss: WebSocketServer | null = null;
  private sockets = new Set<WebSocket>();
  private _config: Config | null = null;

  constructor(private responder: Responder = () => ({ result: {} })) {}

  get config(): Config {
    if (this._config === null) throw new Error("FakeBridge not started");
    return this._config;
  }

  setResponder(responder: Responder): void {
    this.responder = responder;
  }

  async start(writeToken = true): Promise<void> {
    const projectPath = await mkdtemp(path.join(tmpdir(), "claude-godot-test-"));
    const tokenPath = path.join(projectPath, ".godot", "claude_bridge", "token");
    if (writeToken) {
      await mkdir(path.dirname(tokenPath), { recursive: true });
      await writeFile(tokenPath, this.token);
    }
    this.wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise<void>((resolve) => this.wss!.once("listening", resolve));
    const address = this.wss.address();
    if (address === null || typeof address === "string") throw new Error("unexpected address");
    this._config = { projectPath, bridgePort: address.port, tokenPath, lspPort: 1 };
    this.wss.on("connection", (ws) => {
      this.sockets.add(ws);
      ws.on("close", () => this.sockets.delete(ws));
      ws.on("message", (raw) => this.onMessage(ws, raw.toString()));
    });
  }

  /** Push a JSON-RPC notification to every connected client. */
  notify(method: string, params: unknown): void {
    const text = JSON.stringify({ jsonrpc: "2.0", method, params });
    for (const ws of this.sockets) ws.send(text);
  }

  /** Drop every client, as a closing editor would. */
  dropClients(): void {
    for (const ws of this.sockets) ws.close(1001, "editor shutting down");
  }

  async stop(): Promise<void> {
    this.dropClients();
    await new Promise<void>((resolve) => (this.wss ? this.wss.close(() => resolve()) : resolve()));
  }

  private onMessage(ws: WebSocket, raw: string): void {
    const msg = JSON.parse(raw) as { id: number; method: string; params: unknown };
    this.received.push({ id: msg.id, method: msg.method, params: msg.params });
    if (msg.method === "session.hello") {
      const params = msg.params as { token?: string };
      if (params.token !== this.token) {
        ws.send(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32001, message: "Invalid session token" } }));
        return;
      }
      ws.send(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { ok: true, godot_version: "fake" } }));
      return;
    }
    const answer = this.responder({ id: msg.id, method: msg.method, params: msg.params });
    if (answer === "ignore") return;
    ws.send(JSON.stringify({ jsonrpc: "2.0", id: msg.id, ...answer }));
  }
}
