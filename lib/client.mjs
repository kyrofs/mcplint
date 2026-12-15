import { spawn, spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import process from "node:process";

export class JsonRpcError extends Error {
  constructor(code, message, data) {
    super(message);
    this.name = "JsonRpcError";
    this.code = code;
    this.data = data;
  }
}

export class RequestTimeout extends Error {
  constructor(method, ms, oversize = false) {
    super(oversize
      ? `${method} reply line exceeded 4 MiB and was skipped`
      : `${method} did not answer within ${ms} ms`);
    this.name = "RequestTimeout";
    this.method = method;
  }
}

const MAX_STDERR_BYTES = 1024 * 1024;
const MAX_TAIL = 50;
const MAX_BUFFER = 4 * 1024 * 1024 + 1;
// One line may be as large as the whole buffer: a 1.5 MB tools/list reply is
// legal, and dropping it would look like a server that never answered.
const MAX_LINE = 4 * 1024 * 1024;
const MAX_GARBAGE_ITEMS = 100;
const MAX_GARBAGE_BYTES = 256 * 1024;

/**
 * One live MCP server over stdio, framed by newlines, with per-request
 * deadlines. Everything the server prints outside JSON-RPC is collected as
 * evidence instead of being thrown away: that is how stdout pollution becomes
 * a finding rather than a mystery.
 */
function quoteWindows(value) {
  const text = String(value);
  return /[\s"&|<>^]/.test(text) ? '"' + text.replaceAll('"', '\\"') + '"' : text;
}

function windowsCommandLine(command, args) {
  return [command, ...args].map(quoteWindows).join(" ");
}

// Every started client owns a detached child group. If mcplint is interrupted,
// those groups must be killed too, or the server under test outlives the run.
const liveClients = new Set();

export async function closeAllClients() {
  await Promise.all([...liveClients].map((client) => client.close().catch(() => {})));
  liveClients.clear();
}

export class McpClient {
  #child = null;
  #buffer = "";
  #skippingLine = false;
  #nextId = 1;
  #issued = new Set();
  #pending = new Map();
  #closed = false;
  #garbageBytes = 0;
  #skipUntilNewline = false;
  // A notification has no id, so a rejection arrives as id null within a short
  // window: without the flag it would be filed as an orphan and forgotten.
  #awaitNotifyReply = false;
  #notified = false;
  #initializedNotify = false;
  #pendingNotify = null;
  #parserProbe = false;

  constructor({ command, args = [], cwd, env, requestTimeoutMs = 8_000 }) {
    this.command = command;
    this.args = args;
    this.cwd = cwd;
    this.env = env;
    this.requestTimeoutMs = requestTimeoutMs;
    this.garbage = [];
    this.unhandled = [];
    this.orphans = [];
    this.protocolErrors = [];
    this.oversizeLines = 0;
    this.#skippingLine = false;
    this.notifyError = null;
    this.badVersion = 0;
    this.stdinClosed = null;
    this.timeouts = [];
    this.stderrTail = [];
    this.exitInfo = null;
    this.startedAt = 0;
  }

  start() {
    this.startedAt = Date.now();
    liveClients.add(this);
    // A Windows .cmd shim cannot be spawned without a shell, but shell mode
    // concatenates arguments without quoting, so build the command line here.
    this.#child =
      process.platform === "win32"
        ? spawn(windowsCommandLine(this.command, this.args), {
            cwd: this.cwd,
            env: this.env ?? process.env,
            stdio: ["pipe", "pipe", "pipe"],
            shell: true,
            windowsVerbatimArguments: true,
          })
        : spawn(this.command, this.args, {
            cwd: this.cwd,
            env: this.env ?? process.env,
            stdio: ["pipe", "pipe", "pipe"],
            // Own process group: `mcplint -- npx wrapper` leaves grandchildren
            // behind, and only a group kill reaches them.
            detached: true,
          });
    this.#child.stdout.setEncoding("utf8");
    this.#child.stderr.setEncoding("utf8");
    this.#child.stdout.on("data", (chunk) => this.#onStdout(chunk));
    let stderrBytes = 0;
    this.#child.stderr.on("data", (chunk) => {
      stderrBytes += Buffer.byteLength(chunk);
      if (stderrBytes > MAX_STDERR_BYTES) return;
      for (const line of String(chunk).slice(0, 16_384).split("\n")) {
        if (!line.trim()) continue;
        this.stderrTail.push(line);
        if (this.stderrTail.length > MAX_TAIL) this.stderrTail.shift();
      }
    });
    this.#child.stdin.on("error", (error) => {
      // A server that closes stdin can no longer hear probes: record it once
      // and fail the pending calls instead of charging a timeout for each.
      if (this.exited) return;
      this.stdinClosed = error.code ?? error.message;
      this.#failPending(new Error("server closed its stdin"));
    });
    this.#child.on("error", (error) => {
      this.exitInfo = { error: error.message };
      this.#failPending(new Error(`server failed to start: ${error.message}`));
    });
    this.#child.on("exit", (code, signal) => {
      this.exitInfo = { code, signal };
      this.#failPending(new Error(`server exited (code ${code}, signal ${signal})`));
    });
    return this;
  }

  get exited() {
    return this.exitInfo !== null;
  }

  #failPending(error) {
    for (const [, entry] of this.#pending) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.#pending.clear();
  }

  #note(text) {
    // A flooding server must not buy memory with every invalid line.
    if (this.#garbageBytes >= MAX_GARBAGE_BYTES || this.garbage.length >= MAX_GARBAGE_ITEMS) {
      if (this.garbage.length === MAX_GARBAGE_ITEMS) this.garbage.push("further garbage lines omitted");
      return;
    }
    this.#garbageBytes += text.length;
    this.garbage.push(text);
  }

  #onStdout(chunk) {
    this.#buffer += chunk;
    for (;;) {
      const index = this.#buffer.indexOf("\n");
      if (index < 0) {
        // A line longer than the cap is skipped whole: remember that and drop
        // the bytes until its newline arrives, instead of letting a truncated
        // fragment masquerade as garbage.
        if (this.#skippingLine || this.#buffer.length > MAX_LINE) {
          this.#skippingLine = true;
          this.#buffer = "";
        }
        return;
      }
      if (this.#skippingLine) {
        this.#skippingLine = false;
        this.oversizeLines += 1;
        this.#buffer = this.#buffer.slice(index + 1);
        continue;
      }
      const line = this.#buffer.slice(0, index).trim();
      this.#buffer = this.#buffer.slice(index + 1);
      if (line.length > MAX_LINE) {
        this.oversizeLines += 1;
        continue;
      }
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        this.#note(line.slice(0, 200));
        continue;
      }
      if (message === null || typeof message !== "object" || Array.isArray(message)) {
        this.#note(line.slice(0, 200));
        continue;
      }
      // Every response must be JSON-RPC 2.0: a 1.0 reply is not a valid answer
      // even when it carries the right id.
      if (message.jsonrpc !== "2.0") this.badVersion = (this.badVersion ?? 0) + 1;
      // A notification must never be answered, with an error, a result, or an
      // invented id. A parser probe deliberately provokes an id-less error, so
      // it is the one case that is allowed.
      const parseReply = message.error?.code === -32700;
      if (!parseReply && !this.#parserProbe && this.#notified && message.method === undefined) {
        if (message.id === null && (message.error || "result" in message)) {
          // Only notifications/initialized is probed for an illegal answer;
          // a rejected notifications/cancelled is tolerated by the audit.
          if (this.#pendingNotify === "notifications/initialized") {
            this.notifyError = message.error
              ? `${message.error.code} ${message.error.message}`
              : "notification answered with a result";
          }
          continue;
        }
        if (message.id !== null && message.id !== undefined && message.id !== "mcplint-broken" && !this.#pending.has(message.id)) {
          // A late answer to an earlier request is an orphan, not a notification
          // violation: its id was issued by this client.
          if (this.#issued.has(message.id)) {
            this.orphans.push({ id: message.id, expected: null, late: true });
          } else {
            this.orphans.push({ id: message.id, expected: null });
          }
        }
      }
      // Server-initiated traffic is checked first: a server request may reuse
      // an id the client is also waiting on (both sides count from 1), and
      // answering it with our pending result would corrupt the transcript.
      if (typeof message.method === "string") {
        // Server-initiated requests get an explicit refusal instead of silence:
        // a server waiting forever for an answer is a bug we do not create.
        if (message.id !== undefined) {
          this.send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "mcplint: client-side methods are not implemented" } });
        } else {
          this.unhandled.push(message.method);
        }
        continue;
      }
      if (message.id !== undefined && message.id !== null && this.#pending.has(message.id)) {
        const entry = this.#pending.get(message.id);
        this.#pending.delete(message.id);
        clearTimeout(entry.timer);
        const hasError = Object.hasOwn(message, "error");
        const hasResult = Object.hasOwn(message, "result");
        if (hasError && hasResult) {
          this.protocolErrors.push("reply carries both result and error");
          entry.reject(new Error("malformed JSON-RPC reply: both result and error present"));
        } else if (!hasError && !hasResult) {
          this.protocolErrors.push("reply carries neither result nor error");
          entry.reject(new Error("malformed JSON-RPC reply: neither result nor error present"));
        } else if (hasError) {
          // `error: null` or a non-object is not a JSON-RPC error object:
          // accepting it would report a broken reply as a success.
          if (message.error === null || typeof message.error !== "object" || Array.isArray(message.error) || typeof message.error.code !== "number") {
            this.protocolErrors.push("malformed JSON-RPC error object");
            entry.reject(new Error("malformed JSON-RPC error object"));
          } else {
            entry.reject(new JsonRpcError(message.error.code, message.error.message, message.error.data));
          }
        } else {
          entry.resolve(message.result);
        }
        continue;
      }
      // A response whose id the client never sent: a parse-error reply
      // (id null) or a server answering a request that already timed out.
      if (message.error !== undefined || message.result !== undefined) {
        this.orphans.push({ id: message.id ?? null, error: message.error ?? null });
        continue;
      }
      this.#note(line.slice(0, 200));
    }
  }

  send(payload) {
    // A server that exited cannot answer: failing fast keeps the audit from
    // charging one timeout per probe against a process that is already gone.
    if (this.exited || !this.#child || this.#child.killed) {
      throw Object.assign(new Error("server has exited"), { exited: true });
    }
    this.#child.stdin.write(JSON.stringify(payload) + "\n");
  }

  /** Writes a line verbatim, including invalid JSON: used by the parser probe. */
  writeRaw(line) {
    this.#parserProbe = true;
    if (this.exited || !this.#child || this.#child.killed) {
      throw Object.assign(new Error("server has exited"), { exited: true });
    }
    this.#child.stdin.write(line.endsWith("\n") ? line : line + "\n");
    this.#parserProbe = false;
  }

  async notify(method, params) {
    const payload = { jsonrpc: "2.0", method };
    if (params !== undefined) payload.params = params;
    this.#notified = true;
    this.#pendingNotify = method;
    this.send(payload);
    // An answer may legitimately trail the notification: wait for the reply or
    // the deadline instead of sampling one hot window and killing the child.
    const deadline = Date.now() + Math.min(1_500, this.requestTimeoutMs ?? 1_500);
    while (Date.now() < deadline && !this.notifyError && !this.exited) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  request(method, params, { timeoutMs = this.requestTimeoutMs } = {}) {
    const id = this.#nextId++;
    this.#issued.add(id);
    const payload = { jsonrpc: "2.0", id, method };
    if (params !== undefined) payload.params = params;
    return new Promise((resolve, reject) => {
      const oversizeAtStart = this.oversizeLines;
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        const skipped = this.oversizeLines > oversizeAtStart;
        this.timeouts.push({ method, ms: timeoutMs, oversize: skipped });
        reject(new RequestTimeout(method, timeoutMs, skipped));
      }, timeoutMs);
      this.#pending.set(id, { resolve, reject, timer });
      try {
        this.send(payload);
      } catch (error) {
        clearTimeout(timer);
        this.#pending.delete(id);
        reject(error);
      }
    });
  }

  async close({ graceMs = 750 } = {}) {
    liveClients.delete(this);
    if (this.#closed) return;
    this.#closed = true;
    const child = this.#child;
    if (!child) return;
    try {
      child.stdin.end();
    } catch {
      // The pipe is already gone; the child is dead either way.
    }
    if (process.platform === "win32") {
      // The shell child is cmd.exe, so killing it leaves the server running.
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
        timeout: graceMs * 4,
      });
    } else {
      // A `setsid` descendant leaves the server group, so a group signal alone
      // would orphan it; snapshot the process tree before any signal is sent.
      const descendants = descendantPids(child.pid);
      const group = () => {
        try {
          process.kill(-child.pid, "SIGTERM");
        } catch {
          child.kill("SIGTERM");
        }
      };
      const groupKill = () => {
        for (const pid of descendants) {
          try {
            process.kill(pid, "SIGKILL");
          } catch {
            // Already gone.
          }
        }
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      };
      group();
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, graceMs);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
      // The direct child may be gone while its group survives: probe the group
      // and finish it, so no grandchild outlives the audit.
      groupKill();
    }
    // A surviving grandchild can inherit the pipes and keep the event loop
    // alive long after the audit is over.
    child.stdout?.destroy();
    child.stderr?.destroy();
  }
}

// Every process whose ancestry reaches `root`, deepest first, read from /proc
// before the signals: after the parent dies a child is reparented and lost.
function descendantPids(root) {
  if (process.platform !== "linux") return [];
  const children = new Map();
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    let stat;
    try {
      stat = readFileSync(`/proc/${entry}/stat`, "utf8");
    } catch {
      continue;
    }
    const tail = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const ppid = Number(tail[1]);
    if (!Number.isInteger(ppid)) continue;
    if (!children.has(ppid)) children.set(ppid, []);
    children.get(ppid).push(Number(entry));
  }
  const ordered = [];
  const walk = (pid) => {
    for (const kid of children.get(pid) ?? []) {
      walk(kid);
      ordered.push(kid);
    }
  };
  walk(root);
  return ordered;
}
