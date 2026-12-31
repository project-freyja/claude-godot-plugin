import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import type { Config } from "./config.js";
import { log } from "./log.js";
import { fail, type ToolError } from "./result.js";

/** One captured line of the game's stdout or stderr. */
export interface OutputLine {
  readonly seq: number;
  readonly stream: "stdout" | "stderr";
  readonly text: string;
  /** Milliseconds since the run started. */
  readonly t_ms: number;
}

/** A Godot error block: the header line plus its indented `at:` and backtrace lines. */
export interface GodotError {
  readonly seq: number;
  readonly kind: "error" | "script_error" | "user_error" | "warning" | "script_warning" | "user_warning" | "shader_error";
  readonly message: string;
  /** The `at:` location, when Godot printed one. */
  readonly at?: { readonly func: string; readonly file: string; readonly line: number } | undefined;
  /** Further indented lines, such as a GDScript backtrace. */
  readonly detail: string[];
}

const HEADER = /^(SCRIPT ERROR|USER ERROR|USER WARNING|SCRIPT WARNING|SHADER ERROR|ERROR|WARNING): (.*)$/;
const AT = /^\s+at:\s+(.*?)\s+\((.*?):(\d+)\)\s*$/;

const KINDS: Record<string, GodotError["kind"]> = {
  "SCRIPT ERROR": "script_error",
  "USER ERROR": "user_error",
  "USER WARNING": "user_warning",
  "SCRIPT WARNING": "script_warning",
  "SHADER ERROR": "shader_error",
  ERROR: "error",
  WARNING: "warning",
};

/**
 * Groups Godot's stderr into error blocks. A block starts at a line such as
 * `SCRIPT ERROR: Invalid call...` and takes the indented lines after it:
 * `   at: _ready (res://x.gd:5)` and any backtrace Godot prints.
 */
export function parseGodotErrors(lines: readonly OutputLine[]): GodotError[] {
  const errors: GodotError[] = [];
  let current: { seq: number; kind: GodotError["kind"]; message: string; at?: GodotError["at"]; detail: string[] } | null = null;
  const flush = (): void => {
    if (current) errors.push(current.at ? { ...current } : { seq: current.seq, kind: current.kind, message: current.message, detail: current.detail });
    current = null;
  };
  for (const line of lines) {
    if (line.stream !== "stderr") continue;
    const header = HEADER.exec(line.text);
    if (header) {
      flush();
      current = { seq: line.seq, kind: KINDS[header[1] ?? "ERROR"] ?? "error", message: header[2] ?? "", detail: [] };
      continue;
    }
    if (current && /^\s/.test(line.text)) {
      const at = AT.exec(line.text);
      if (at && !current.at) {
        current.at = { func: at[1] ?? "", file: at[2] ?? "", line: Number.parseInt(at[3] ?? "0", 10) };
      } else if (line.text.trim() !== "") {
        current.detail.push(line.text.trim());
      }
      continue;
    }
    flush();
  }
  flush();
  return errors;
}

/** Fixed-size line store with a monotonically increasing cursor. */
export class OutputBuffer {
  private readonly lines: OutputLine[] = [];
  private nextSeq = 1;
  private partial: Record<"stdout" | "stderr", string> = { stdout: "", stderr: "" };
  private waiters: Array<() => void> = [];

  constructor(private readonly capacity = 2000) {}

  /** Resolves true when a line is added, or false after timeoutMs. */
  waitForChange(timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== wake);
        resolve(false);
      }, timeoutMs);
      const wake = (): void => {
        clearTimeout(timer);
        resolve(true);
      };
      this.waiters.push(wake);
    });
  }

  /** Wakes every waiter without adding a line, as when the game exits. */
  wake(): void {
    const waiters = this.waiters;
    this.waiters = [];
    for (const w of waiters) w();
  }

  /** Appends a chunk, splitting it into lines; a trailing partial line waits for more. */
  push(stream: "stdout" | "stderr", chunk: string, t_ms: number): void {
    const text = this.partial[stream] + chunk;
    const parts = text.split(/\r?\n/);
    this.partial[stream] = parts.pop() ?? "";
    for (const part of parts) this.add(stream, part, t_ms);
  }

  /** Flushes partial lines, at the end of a run. */
  flush(t_ms: number): void {
    for (const stream of ["stdout", "stderr"] as const) {
      if (this.partial[stream] !== "") {
        this.add(stream, this.partial[stream], t_ms);
        this.partial[stream] = "";
      }
    }
  }

  private add(stream: "stdout" | "stderr", text: string, t_ms: number): void {
    this.lines.push({ seq: this.nextSeq++, stream, text, t_ms });
    if (this.lines.length > this.capacity) this.lines.shift();
    this.wake();
  }

  /** Total lines ever captured; `seq` of the newest line. */
  get total(): number {
    return this.nextSeq - 1;
  }

  /** Oldest sequence number still held, or 0 when empty. */
  get oldest(): number {
    return this.lines[0]?.seq ?? 0;
  }

  all(): readonly OutputLine[] {
    return this.lines;
  }

  /** Lines with seq greater than `after`. */
  after(seq: number): OutputLine[] {
    return this.lines.filter((l) => l.seq > seq);
  }

  /** The last `count` lines. */
  tail(count: number): OutputLine[] {
    return this.lines.slice(Math.max(0, this.lines.length - count));
  }
}

export interface StartOptions {
  readonly scene?: string | undefined;
  readonly args?: readonly string[] | undefined;
  readonly headless?: boolean | undefined;
}

export interface RunStatus {
  readonly running: boolean;
  /** The game's ClaudeRuntime is connected to the bridge; null when the editor cannot be asked. */
  readonly runtime_connected: boolean | null;
  readonly pid: number | null;
  readonly scene: string | null;
  readonly command: string[] | null;
  readonly started_at: string | null;
  readonly uptime_ms: number | null;
  readonly exit_code: number | null;
  readonly signal: string | null;
  readonly lines_total: number;
  readonly errors_total: number;
}

const SCENE_EXTENSIONS = [".tscn", ".scn"];

/** What the runner reports as it happens, for MCP log notifications. */
export type RunEvent =
  | { readonly type: "error"; readonly error: GodotError }
  | { readonly type: "exit"; readonly exit_code: number | null; readonly signal: string | null; readonly errors_total: number };
export type RunEventHandler = (event: RunEvent) => void;

/** Lines of stderr that end an error block only once a later line arrives, so emit after a pause. */
const ERROR_SETTLE_MS = 60;

/**
 * Launches the project as a child process of the server and keeps its
 * output. One run at a time: a second start while one runs is refused.
 * The server, not the editor, runs the game so the output is captured
 * whole and the editor's debugger never pauses it on an error (decision 020).
 */
export class GameRunner {
  private child: ChildProcess | null = null;
  private buffer = new OutputBuffer();
  private scene: string | null = null;
  private command: string[] | null = null;
  private startedAt: number | null = null;
  private exitCode: number | null = null;
  private signal: string | null = null;
  private exited: Promise<void> | null = null;

  /**
   * @param resolveBinary the Godot executable to launch, or an error
   * @param runtimeConnected whether the editor sees the game's ClaudeRuntime
   *   connected; null when the editor cannot be asked
   * @param prepare run by the editor before the game spawns (a source scan,
   *   as its own Play does); failures are ignored
   */
  constructor(
    private readonly config: Config,
    private readonly resolveBinary: () => Promise<string | ToolError>,
    private readonly runtimeConnected: () => Promise<boolean | null> = async () => null,
    private readonly prepare: () => Promise<void> = async () => {},
  ) {}

  private listeners: RunEventHandler[] = [];
  private lastEmittedErrorSeq = 0;
  private errorTimer: NodeJS.Timeout | null = null;

  onEvent(handler: RunEventHandler): void {
    this.listeners.push(handler);
  }

  private emit(event: RunEvent): void {
    for (const l of this.listeners) {
      try {
        l(event);
      } catch (err) {
        log.warn(`run event handler failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  /** Emits every parsed error block not yet reported. */
  private emitNewErrors(): void {
    for (const error of parseGodotErrors(this.buffer.all())) {
      if (error.seq > this.lastEmittedErrorSeq) {
        this.lastEmittedErrorSeq = error.seq;
        this.emit({ type: "error", error });
      }
    }
  }

  private scheduleErrorScan(): void {
    if (this.errorTimer) clearTimeout(this.errorTimer);
    this.errorTimer = setTimeout(() => {
      this.errorTimer = null;
      this.emitNewErrors();
    }, ERROR_SETTLE_MS);
  }

  get running(): boolean {
    return this.child !== null && this.child.exitCode === null && this.child.signalCode === null;
  }

  /** `res://` path of a scene inside the project, or an error. */
  private resolveScene(raw: string): { res: string } | ToolError {
    const rel = raw.startsWith("res://") ? raw.slice("res://".length) : raw.replace(/^\/+/, "");
    const abs = path.resolve(this.config.projectPath, rel);
    const root = this.config.projectPath.endsWith(path.sep) ? this.config.projectPath : this.config.projectPath + path.sep;
    if (!abs.startsWith(root)) return fail("INVALID_PATH", `Not inside the project: ${raw}`);
    if (!SCENE_EXTENSIONS.includes(path.extname(abs).toLowerCase())) {
      return fail("INVALID_PATH", `Not a scene file: ${raw}`, "Scenes end in .tscn or .scn.");
    }
    if (!existsSync(abs)) {
      return fail("NOT_FOUND", `No file at res://${rel}`, "Save the scene first; the game loads scenes from disk, not from the editor.");
    }
    return { res: "res://" + path.relative(this.config.projectPath, abs).split(path.sep).join("/") };
  }

  async start(options: StartOptions): Promise<Record<string, unknown> | ToolError> {
    if (this.running) {
      return fail("GODOT_ERROR", `A game is already running (pid ${this.child?.pid})`, "Call godot_run_stop first, or godot_run_status to see it.");
    }
    const binary = await this.resolveBinary();
    if (typeof binary !== "string") return binary;
    let scene: string | null = null;
    if (options.scene !== undefined) {
      const resolved = this.resolveScene(options.scene);
      if ("ok" in resolved) return resolved;
      scene = resolved.res;
    }
    const args = ["--path", this.config.projectPath];
    if (options.headless) args.push("--headless");
    if (scene) args.push(scene);
    for (const a of options.args ?? []) args.push(a);
    args.push("--", `--claude-bridge-port=${this.config.bridgePort}`);
    await this.prepare();

    this.buffer = new OutputBuffer();
    this.lastEmittedErrorSeq = 0;
    this.scene = scene;
    this.command = [binary, ...args];
    this.exitCode = null;
    this.signal = null;
    const started = Date.now();
    this.startedAt = started;
    const child = spawn(binary, args, { stdio: ["ignore", "pipe", "pipe"], cwd: this.config.projectPath });
    this.child = child;
    const buffer = this.buffer;
    child.stdout?.on("data", (d: Buffer) => buffer.push("stdout", d.toString(), Date.now() - started));
    child.stderr?.on("data", (d: Buffer) => {
      buffer.push("stderr", d.toString(), Date.now() - started);
      this.scheduleErrorScan();
    });
    this.exited = new Promise<void>((resolve) => {
      child.once("error", (err: Error) => {
        buffer.push("stderr", `[godot-mcp] failed to start ${binary}: ${err.message}\n`, Date.now() - started);
      });
      child.once("close", (code: number | null, sig: NodeJS.Signals | null) => {
        buffer.flush(Date.now() - started);
        this.exitCode = code;
        this.signal = sig;
        log.info(`game exited: code ${code}, signal ${sig}`);
        if (this.errorTimer) clearTimeout(this.errorTimer);
        this.errorTimer = null;
        this.emitNewErrors();
        this.emit({ type: "exit", exit_code: code, signal: sig, errors_total: parseGodotErrors(buffer.all()).length });
        buffer.wake();
        resolve();
      });
    });
    // Wait for the runtime autoload to connect, up to 3 s, and at least long
    // enough to catch a game that dies at once (bad binary, broken scene).
    let runtime: boolean | null = false;
    const deadline = started + 3000;
    while (Date.now() < deadline) {
      await Promise.race([this.exited, new Promise((r) => setTimeout(r, 150))]);
      if (!this.running) break;
      runtime = await this.runtimeConnected();
      if (runtime === true) break;
      if (runtime === null && Date.now() - started >= 1200) break;
    }
    return {
      running: this.running,
      pid: child.pid ?? null,
      scene,
      command: this.command,
      runtime_connected: this.running ? runtime : false,
      exit_code: this.exitCode,
      signal: this.signal,
      output: this.buffer.tail(20).map((l) => l.text),
      errors: parseGodotErrors(this.buffer.all()),
    };
  }

  async stop(timeoutMs = 5000): Promise<Record<string, unknown> | ToolError> {
    const child = this.child;
    if (!child || !this.running) {
      return fail("NOT_FOUND", "No game is running", "Call godot_run_start to launch one; godot_run_status shows the last run.");
    }
    const uptime = Date.now() - (this.startedAt ?? Date.now());
    child.kill("SIGTERM");
    const timer = setTimeout(() => {
      if (this.running) child.kill("SIGKILL");
    }, timeoutMs);
    await this.exited;
    clearTimeout(timer);
    return {
      stopped: true,
      pid: child.pid ?? null,
      exit_code: this.exitCode,
      signal: this.signal,
      uptime_ms: uptime,
      lines_total: this.buffer.total,
      errors_total: parseGodotErrors(this.buffer.all()).length,
    };
  }

  async status(): Promise<Record<string, unknown>> {
    const running = this.running;
    const status: RunStatus = {
      running,
      runtime_connected: running ? await this.runtimeConnected() : false,
      pid: this.child?.pid ?? null,
      scene: this.scene,
      command: this.command,
      started_at: this.startedAt === null ? null : new Date(this.startedAt).toISOString(),
      uptime_ms: this.startedAt === null ? null : running ? Date.now() - this.startedAt : null,
      exit_code: this.exitCode,
      signal: this.signal,
      lines_total: this.buffer.total,
      errors_total: parseGodotErrors(this.buffer.all()).length,
    };
    return { ...status };
  }

  async output(options: {
    after?: number | undefined;
    count?: number | undefined;
    stream?: "stdout" | "stderr" | "all" | undefined;
    wait_ms?: number | undefined;
    wait_for?: "any" | "error" | "exit" | undefined;
  }): Promise<Record<string, unknown>> {
    const waitMs = options.wait_ms ?? 0;
    const waitFor = options.wait_for ?? "any";
    // "any" without a cursor waits for output newer than what exists now;
    // "error" looks at the range this call returns, so an error that is
    // already there answers at once.
    const baseline = options.after ?? this.buffer.total;
    const errorFrom = options.after ?? 0;
    const satisfied = (): boolean => {
      if (waitFor === "exit") return !this.running;
      if (waitFor === "error") return parseGodotErrors(this.buffer.after(errorFrom)).length > 0;
      return this.buffer.total > baseline;
    };
    const startedWaiting = Date.now();
    let timedOut = false;
    if (waitMs > 0) {
      const deadline = startedWaiting + waitMs;
      while (!satisfied()) {
        if (!this.running) break;
        const left = deadline - Date.now();
        if (left <= 0) {
          timedOut = true;
          break;
        }
        // An error block ends only when its last line has arrived; give it a moment.
        if (await this.buffer.waitForChange(left)) await new Promise((r) => setTimeout(r, ERROR_SETTLE_MS));
      }
    }
    const count = options.count ?? 100;
    let lines = options.after === undefined ? this.buffer.tail(count) : this.buffer.after(options.after).slice(0, count);
    const stream = options.stream ?? "all";
    if (stream !== "all") lines = lines.filter((l) => l.stream === stream);
    const errors = parseGodotErrors(options.after === undefined ? this.buffer.all() : this.buffer.after(options.after));
    const last = lines[lines.length - 1]?.seq ?? options.after ?? this.buffer.total;
    const result: Record<string, unknown> = {
      running: this.running,
      exit_code: this.exitCode,
      lines,
      errors,
      next: Math.max(last, options.after ?? 0),
      total: this.buffer.total,
      dropped: options.after !== undefined && this.buffer.oldest > options.after + 1 ? this.buffer.oldest - options.after - 1 : 0,
      more: this.buffer.total > last,
    };
    if (waitMs > 0) {
      result["waited_ms"] = Date.now() - startedWaiting;
      result["timed_out"] = timedOut;
    }
    return result;
  }

  /** Kills the game when the server goes away, so no orphan keeps the port. */
  dispose(): void {
    if (this.running) this.child?.kill("SIGKILL");
  }
}
