import { McpClient, JsonRpcError, RequestTimeout } from "./client.mjs";
import { VERSION } from "./version.mjs";

// The newest revision we know the rules of; the server answers with the one it
// picked, and MCP002 checks that answer.
const PROTOCOL_VERSION = "2025-11-25";
// A legitimately long catalogue is not a defect: only a non-terminating
// cursor is. The cap keeps a runaway server bounded while fitting real
// catalogues; hitting it is reported with the real limit.
const MAX_PAGES = 1000;

function now() {
  return Date.now();
}

let activeClient = null;

async function attempt(label, fn) {
  if (!activeClient || activeClient.exited) return { ok: false, exited: true, error: "server has exited", ms: 0 };
  if (activeClient.stdinClosed) return { ok: false, exited: true, error: "server closed its stdin", ms: 0 };
  const started = now();
  try {
    return { ok: true, value: await fn(), ms: now() - started };
  } catch (error) {
    return {
      ok: false,
      error: error.message,
      code: typeof error?.code === "number" ? error.code : null,
      kind: error?.exited ? "exited" : error instanceof RequestTimeout || error?.timeout === true ? "timeout" : "error",
      ms: now() - started,
    };
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Drives one server through the probes every client performs, and returns
 * evidence. No tool is ever called with real arguments: the only call uses a
 * name that cannot exist, which is safe by construction.
 */
export async function audit({
  command,
  args = [],
  cwd,
  env,
  url,
  client: suppliedClient,
  timeoutMs = 8_000,
  serverName,
} = {}) {
  if (!command && !url && !suppliedClient) throw new Error("audit() needs a command, a url or a client");
  const client = suppliedClient ?? new McpClient({ command, args, cwd, env, requestTimeoutMs: timeoutMs });
  activeClient = client;
  const evidence = {
    command: command ?? null,
    url: url ?? null,
    args,
    serverName: serverName ?? null,
    requestedVersion: PROTOCOL_VERSION,
    startedAt: new Date().toISOString(),
    init: null,
    ping: null,
    tools: [],
    toolPages: 0,
    resources: null,
    prompts: null,
    cursorLoop: false,
    duplicates: [],
    unknownMethod: null,
    malformed: null,
    missingTool: null,
    cancellationAlive: null,
    garbage: [],
    orphans: [],
    timeouts: [],
    unhandled: [],
    stderrTail: [],
    exit: null,
    fatal: null,
  };

  client.start();

  const init = await attempt("initialize", () =>
    client.request(
      "initialize",
      {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "mcplint", version: VERSION },
      },
      { timeoutMs },
    ),
  );
  evidence.init = init;
  if (!init.ok) {
    evidence.fatal = `initialize failed: ${init.error}`;
    if (init.kind === "timeout") evidence.timeouts.push({ method: "initialize", ms: init.ms });
    evidence.garbage = [...client.garbage];
    evidence.orphans = [...client.orphans];
    evidence.protocolErrors = [...(client.protocolErrors ?? [])];
    evidence.timeouts = [...client.timeouts];
    evidence.badVersion = client.badVersion ?? 0;
    evidence.oversizeLines = client.oversizeLines ?? 0;
    evidence.stdinClosed = client.stdinClosed;
    if (init.kind === "timeout" && evidence.timeouts.length === 0) {
      evidence.timeouts.push({ method: "initialize", ms: init.ms });
    }
    evidence.exit = client.exitInfo;
    evidence.http = client.evidence ?? null;
    await client.close();
    return evidence;
  }

  evidence.notifyError = null;
  try {
    await client.notify("notifications/initialized");
    // A server may answer late; the verdict is read after all probes finish
    // so any answer during the session is attributed to the notification.
  } catch (error) {
    evidence.notifyError = error.message;
  }

  evidence.ping = await attempt("ping", () => client.request("ping", undefined, { timeoutMs }));

  // tools/list, following pagination cursors the way a real client does.
  const seenCursors = new Set();
  let cursor = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await attempt("tools/list", () =>
      client.request("tools/list", cursor ? { cursor } : undefined, { timeoutMs }),
    );
    if (!result.ok) {
      // A prompts-only or resources-only server may answer -32601, which is
      // legal when initialize did not advertise the tools capability.
      // -32601 is a legal answer only on page 0 (prompts-only servers).
      // A later page failing hides the rest of the catalogue.
      const methodMissing = page === 0 && (result.code === -32601 || /method not found/i.test(result.error ?? ""));
      evidence.toolsAvailable = !methodMissing;
      if (!methodMissing) {
        // A later page that fails hides the rest of the catalogue: the audit
        // must not report the partial list as success.
        evidence.paginationError = `tools/list page ${page + 1} failed: ${result.error}`;
        evidence.listOk = false;
        evidence.fatal = evidence.paginationError;
      }
      break;
    }
    evidence.listOk = true;
    evidence.toolPages += 1;
    const tools = Array.isArray(result.value?.tools) ? result.value.tools : [];
    // Keep the raw shape: schema checks need the original JSON.
    for (const tool of tools) evidence.tools.push(tool);
    const next = result.value?.nextCursor;
    if (!next) break;
    if (seenCursors.has(next)) {
      evidence.cursorLoop = true;
      break;
    }
    seenCursors.add(next);
    cursor = String(next);
    if (page === MAX_PAGES - 1) evidence.paginationTruncated = true;
  }

  const names = evidence.tools.map((tool) => String(tool?.name ?? ""));
  evidence.duplicates = [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];

  const capabilities = evidence.init.value?.capabilities ?? {};

  // A server that advertises resources must list them and read the first one.
  if (isObject(capabilities.resources)) {
    const probe = { listOk: false, count: 0, readOk: null, readError: null, pages: 0, cursorLoop: false };
    const seen = new Set();
    let cursor = null;
    let firstItem = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const listed = await attempt("resources/list", () =>
        client.request("resources/list", cursor ? { cursor } : undefined, { timeoutMs }),
      );
      if (!listed.ok) {
        // Any failing page hides the rest of the catalogue.
        probe.listOk = false;
        probe.listError = listed.error;
        break;
      }
      probe.listOk = true;
      probe.pages += 1;
      const items = Array.isArray(listed.value?.resources) ? listed.value.resources : [];
      probe.count += items.length;
      if (!firstItem && items[0]) firstItem = items[0];
      const next = listed.value?.nextCursor;
      if (!next) break;
      if (seen.has(next)) {
        probe.cursorLoop = true;
        break;
      }
      seen.add(next);
      cursor = String(next);
      if (page === MAX_PAGES - 1) probe.truncated = true;
    }
    const first = firstItem;
    if (first && typeof first.uri !== "string") {
      probe.readOk = false;
      probe.readError = "first resource has no uri";
    } else if (first) {
      const read = await attempt("resources/read", () =>
        client.request("resources/read", { uri: first.uri }, { timeoutMs }),
      );
      probe.readOk = Boolean(read.ok && Array.isArray(read.value?.contents) && read.value.contents.length > 0);
      probe.readError = read.ok ? (probe.readOk ? null : "resources/read returned no contents") : read.error;
    }
    evidence.resources = probe;
  }

  // Prompts likewise: list, then resolve the first prompt.
  if (isObject(capabilities.prompts)) {
    const probe = { listOk: false, count: 0, getOk: null, getError: null, pages: 0, cursorLoop: false };
    const seen = new Set();
    let cursor = null;
    let first = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const listed = await attempt("prompts/list", () => client.request("prompts/list", cursor ? { cursor } : undefined, { timeoutMs }));
      if (!listed.ok) {
        probe.listOk = false;
        probe.listError = listed.error;
        break;
      }
      probe.listOk = true;
      probe.pages += 1;
      const prompts = Array.isArray(listed.value?.prompts) ? listed.value.prompts : [];
      probe.count += prompts.length;
      if (!first && prompts[0]) first = prompts[0];
      const next = listed.value?.nextCursor;
      if (!next) break;
      if (seen.has(next)) {
        probe.cursorLoop = true;
        break;
      }
      seen.add(next);
      cursor = String(next);
      if (page === MAX_PAGES - 1) probe.truncated = true;
    }
    if (probe.listOk) {
      if (first?.name) {
        const declared = Array.isArray(first.arguments) ? first.arguments : [];
        const required = declared.filter((arg) => arg?.required);
        const request = { name: first.name };
        if (declared.length > 0) request.arguments = {};
        // Declared arguments are supplied as placeholders: skipping the call
        // would leave MCP029 unverified for every prompt with required args.
        for (const arg of required) request.arguments[arg.name] = "value";
        const got = await attempt("prompts/get", () => client.request("prompts/get", request, { timeoutMs }));
        // A server may legitimately demand arguments the listing never declared;
        // that is a schema gap (MCP029 reports a bad listing), not a broken prompt.
        // Only a prompt that declares optional arguments may demand them at runtime.
        const undeclaredArgs = !got.ok && declared.length > 0 && required.length === 0 && got.code === -32602;
        probe.skipped = undeclaredArgs || got.skipped === true;
        probe.getOk = undeclaredArgs || got.skipped ? null : Boolean(got.ok && Array.isArray(got.value?.messages));
        probe.getError = got.ok || undeclaredArgs || got.skipped ? (probe.getOk ? null : "prompts/get returned no messages") : got.error;
      }
    }
    evidence.prompts = probe;
  }

  // Unknown method: the spec requires -32601.
  evidence.unknownMethod = await attempt("unknown-method", async () => {
    try {
      const result = await client.request("mcplint/definitely-not-a-method", undefined, { timeoutMs });
      return { resolved: true, result };
    } catch (error) {
      if (error instanceof JsonRpcError || error.rpc === true) {
        return { code: error.code, message: error.message };
      }
      throw error;
    }
  });

  // Malformed JSON in, -32700 out, server still alive.
  try {
    client.send?.({ jsonrpc: "2.0", id: "mcplint-broken" });
  } catch {
    // A transport without a raw send (HTTP) probes malformed input by body.
  }
  try {
    await client.writeRaw?.("{not json at all\n");
  } catch {
    // writeRaw is optional: a client without raw writes proves nothing.
  }
  // Wait for the -32700 reply, not a fixed pause: a server answering in 400 ms
  // would look broken to a 250 ms sleep.
  const parseDeadline = Date.now() + Math.min(timeoutMs, 1_000);
  while (Date.now() < parseDeadline && !client.orphans.some((entry) => entry.error?.code === -32700)) {
    await wait(50);
  }
  evidence.malformed = await attempt("malformed-json", async () => {
    const parseError = client.orphans.find((entry) => entry.error?.code === -32700);
    // The liveness ping is a separate observation: a slow or absent ping must
    // not turn a correct -32700 answer into a malformed-JSON finding.
    const alive = await client.request("ping", undefined, { timeoutMs }).then(() => true).catch(() => false);
    return { parseError: Boolean(parseError), alive };
  });

  // tools/call with an impossible name: an error is expected, a hang is not.
  evidence.missingTool = await attempt("missing-tool", async () => {
    try {
      const result = await client.request(
        "tools/call",
        { name: "__mcplint_missing_tool__", arguments: {} },
        { timeoutMs },
      );
      return { isError: result?.isError === true, content: Array.isArray(result?.content) };
    } catch (error) {
      if (error instanceof JsonRpcError || error.rpc === true) return { code: error.code };
      throw error;
    }
  });

  // Cancellation must not take the server down.
  evidence.cancellationAlive = await attempt("cancellation", async () => {
    // A server may reject this notification; that is not what this probe measures.
    const sent = client.notify("notifications/cancelled", { requestId: "mcplint-cancelled", reason: "mcplint probe" });
    if (sent && typeof sent.catch === "function") await sent.catch(() => {});
    await wait(100);
    await client.request("ping", undefined, { timeoutMs });
    return true;
  });

  evidence.garbage = [...client.garbage];
  evidence.orphans = [...client.orphans];
  evidence.protocolErrors = [...(client.protocolErrors ?? [])];
  // Read late so a notification answered after the hot-reply window is still
  // attributed, and a late JSON-RPC 1.0 reply still counts.
  evidence.notifyError = client.notifyError ?? evidence.notifyError ?? null;
  evidence.badVersion = client.badVersion ?? 0;
  evidence.oversizeLines = client.oversizeLines ?? 0;
  evidence.stdinClosed = client.stdinClosed ?? null;
  evidence.timeouts = [...client.timeouts];
  evidence.unhandled = [...client.unhandled];
  evidence.stderrTail = [...client.stderrTail];
  evidence.exit = client.exitInfo;
  evidence.http = client.evidence ?? null;

  await client.close();
  evidence.closedCleanly = client.exitInfo === null || client.exitInfo.code === 0 || client.exitInfo.signal === "SIGTERM";
  evidence.finishedAt = new Date().toISOString();
  return evidence;
}
