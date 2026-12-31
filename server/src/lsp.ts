import net from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Config } from "./config.js";
import { log } from "./log.js";
import { fail, type ToolError } from "./result.js";

/** One diagnostic from the editor's GDScript language server. Lines and columns are 1-based. */
export interface Diagnostic {
  readonly line: number;
  readonly column: number;
  readonly end_line: number;
  readonly end_column: number;
  readonly severity: "error" | "warning" | "information" | "hint";
  readonly message: string;
}

/** Thrown by LspClient; carries a ToolError ready to return. */
export class LspError extends Error {
  constructor(readonly toolError: ToolError) {
    super(toolError.message);
    this.name = "LspError";
  }
}

interface Waiter {
  resolve(diagnostics: Diagnostic[]): void;
  reject(err: LspError): void;
  timer: NodeJS.Timeout;
}

interface PendingRequest {
  resolve(result: unknown): void;
  reject(err: LspError): void;
  timer: NodeJS.Timeout;
}

/** Set GODOT_MCP_DEBUG_LSP=1 to log every frame to stderr. */
const DEBUG = process.env["GODOT_MCP_DEBUG_LSP"] === "1";

const SEVERITIES: Record<number, Diagnostic["severity"]> = {
  1: "error",
  2: "warning",
  3: "information",
  4: "hint",
};

/**
 * Minimal client for the Godot editor's built-in GDScript language server
 * (decision 014). It uses one feature: open a document with text, collect
 * the `publishDiagnostics` the server sends back, close the document.
 * Connects lazily and reconnects on the next call after a drop.
 */
export class LspClient {
  private socket: net.Socket | null = null;
  private connecting: Promise<void> | null = null;
  private buffer: Buffer = Buffer.alloc(0);
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly waiting = new Map<string, Waiter>();

  constructor(readonly config: Config) {}

  get isConnected(): boolean {
    return this.socket !== null && !this.socket.destroyed;
  }

  /**
   * Diagnostics for `text` as if it were the file at `absolutePath`. The
   * file does not have to exist or match; the server parses what it is sent.
   */
  async diagnose(absolutePath: string, text: string, timeoutMs = 5_000): Promise<Diagnostic[]> {
    await this.ensureConnected();
    const uri = pathToFileURL(absolutePath).href;
    const key = absolutePath;
    if (this.waiting.has(key)) {
      throw new LspError(fail("GODOT_ERROR", `Diagnostics already in flight for ${absolutePath}`));
    }
    const result = new Promise<Diagnostic[]>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(key);
        reject(new LspError(fail("TIMEOUT", `The language server did not report on ${absolutePath} within ${timeoutMs} ms.`)));
      }, timeoutMs);
      this.waiting.set(key, { resolve, reject, timer });
    });
    this.notify("textDocument/didOpen", {
      textDocument: { uri, languageId: "gdscript", version: 1, text },
    });
    try {
      return await result;
    } finally {
      if (this.isConnected) this.notify("textDocument/didClose", { textDocument: { uri } });
    }
  }

  close(): void {
    this.socket?.destroy();
    this.socket = null;
  }

  private async ensureConnected(): Promise<void> {
    if (this.isConnected) return;
    if (this.connecting !== null) return this.connecting;
    this.connecting = this.connect().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async connect(): Promise<void> {
    const { lspPort } = this.config;
    const socket = await new Promise<net.Socket>((resolve, reject) => {
      const s = net.connect({ host: "127.0.0.1", port: lspPort });
      s.once("connect", () => resolve(s));
      s.once("error", (err: Error) =>
        reject(
          new LspError(
            fail(
              "LSP_DISCONNECTED",
              `Could not reach the editor's language server at 127.0.0.1:${lspPort}: ${err.message}`,
              "Open the project in the Godot editor and enable Editor Settings > Network > Language Server. " +
                "Pass --lsp-port or set GODOT_LSP_PORT if it uses another port.",
            ),
          ),
        ),
      );
    });
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => this.onData(chunk));
    socket.on("close", () => {
      if (this.socket === socket) this.socket = null;
      this.rejectAll(fail("LSP_DISCONNECTED", "Language server connection closed."));
    });
    socket.on("error", (err: Error) => log.warn(`lsp socket error: ${err.message}`));

    await this.request("initialize", {
      processId: process.pid,
      rootUri: pathToFileURL(this.config.projectPath).href,
      capabilities: {},
    });
    this.notify("initialized", {});
    log.info(`connected to editor language server on ${lspPort}`);
  }

  private request(method: string, params: unknown, timeoutMs = 5_000): Promise<unknown> {
    const id = this.nextId++;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new LspError(fail("TIMEOUT", `Language server ${method} did not answer within ${timeoutMs} ms.`)));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  private notify(method: string, params: unknown): void {
    this.send({ jsonrpc: "2.0", method, params });
  }

  private send(message: object): void {
    if (this.socket === null) throw new LspError(fail("LSP_DISCONNECTED", "Language server not connected."));
    const body = JSON.stringify(message);
    if (DEBUG) log.info(`lsp -> ${body.slice(0, 300)}`);
    this.socket.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  }

  /** LSP framing: `Content-Length: N\r\n\r\n` then N bytes of JSON, repeated. */
  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const headerEnd = this.buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) return;
      const header = this.buffer.subarray(0, headerEnd).toString("ascii");
      const match = /content-length:\s*(\d+)/i.exec(header);
      if (match === null) {
        log.warn("lsp: frame without Content-Length, dropping connection");
        this.close();
        return;
      }
      const length = Number.parseInt(match[1]!, 10);
      const start = headerEnd + 4;
      if (this.buffer.length < start + length) return;
      const body = this.buffer.subarray(start, start + length).toString("utf8");
      this.buffer = this.buffer.subarray(start + length);
      this.onMessage(body);
    }
  }

  private onMessage(raw: string): void {
    if (DEBUG) log.info(`lsp <- ${raw.slice(0, 300)}`);
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      log.warn(`lsp sent non-JSON: ${raw.slice(0, 200)}`);
      return;
    }
    if (!isObject(msg)) return;

    if (typeof msg["id"] === "number" && !("method" in msg)) {
      const p = this.pending.get(msg["id"]);
      if (p === undefined) return;
      this.pending.delete(msg["id"]);
      clearTimeout(p.timer);
      if (isObject(msg["error"])) {
        p.reject(new LspError(fail("GODOT_ERROR", String(msg["error"]["message"] ?? "language server error"))));
      } else {
        p.resolve(msg["result"]);
      }
      return;
    }

    if (msg["method"] === "textDocument/publishDiagnostics" && isObject(msg["params"])) {
      const params = msg["params"];
      const key = uriToPath(params["uri"]);
      if (key === null) return;
      const waiter = this.waiting.get(key);
      if (waiter === undefined) return;
      this.waiting.delete(key);
      clearTimeout(waiter.timer);
      const list = Array.isArray(params["diagnostics"]) ? params["diagnostics"] : [];
      waiter.resolve(list.map(toDiagnostic).filter((d): d is Diagnostic => d !== null));
    }
  }

  private rejectAll(error: ToolError): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new LspError(error));
    }
    this.pending.clear();
    for (const [, w] of this.waiting) {
      clearTimeout(w.timer);
      w.reject(new LspError(error));
    }
    this.waiting.clear();
  }
}

function uriToPath(uri: unknown): string | null {
  if (typeof uri !== "string") return null;
  try {
    return fileURLToPath(uri);
  } catch {
    return null;
  }
}

function toDiagnostic(raw: unknown): Diagnostic | null {
  if (!isObject(raw) || !isObject(raw["range"])) return null;
  const range = raw["range"];
  const start = isObject(range["start"]) ? range["start"] : {};
  const end = isObject(range["end"]) ? range["end"] : {};
  const severityNum = typeof raw["severity"] === "number" ? raw["severity"] : 1;
  return {
    line: num(start["line"]) + 1,
    column: num(start["character"]) + 1,
    end_line: num(end["line"]) + 1,
    end_column: num(end["character"]) + 1,
    severity: SEVERITIES[severityNum] ?? "error",
    message: String(raw["message"] ?? ""),
  };
}

function num(v: unknown): number {
  return typeof v === "number" ? v : 0;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}
