// Shared plumbing for the fixture servers: newline framing, replies, and the
// parse-error path. Real servers have more features; fixtures need exactly the
// surface mcplint probes.
export function serve({ message, parseError = () => {} }) {
  let buffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      let payload;
      try {
        payload = JSON.parse(line);
      } catch {
        parseError();
        continue;
      }
      message(payload);
    }
  });
  // Stay alive until the client closes the pipe.
  process.stdin.on("end", () => process.exit(0));
}

export const send = (payload) => process.stdout.write(JSON.stringify(payload) + "\n");
export const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
export const fail = (id, code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });
export const parseError = () => send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });

export const INIT = {
  protocolVersion: "2025-06-18",
  capabilities: { tools: {} },
  serverInfo: { name: "fixture", version: "1.0.0" },
  instructions: "Fixture server for mcplint tests. Call read_file with an absolute path.",
};

export const TOOL = {
  name: "read_file",
  title: "Read a file",
  description: "Read a UTF-8 text file from the workspace and return its contents.",
  inputSchema: {
    type: "object",
    properties: {
      path: { type: "string", description: "Absolute path inside the workspace." },
    },
    required: ["path"],
    additionalProperties: false,
  },
  outputSchema: {
    type: "object",
    properties: { contents: { type: "string" } },
    required: ["contents"],
  },
  annotations: { readOnlyHint: true, destructiveHint: false },
};

export function dispatch(payload, { tools = [TOOL], onCall } = {}) {
  if (payload.method === "initialize") return reply(payload.id, INIT);
  if (payload.method === "notifications/initialized") return undefined;
  if (payload.method === "ping") return reply(payload.id, {});
  if (payload.method === "tools/list") return reply(payload.id, { tools });
  if (payload.method === "tools/call") {
    if (onCall) return onCall(payload);
    if (payload.params?.name === tools[0]?.name) return reply(payload.id, { content: [{ type: "text", text: "ok" }] });
    return reply(payload.id, { isError: true, content: [{ type: "text", text: "unknown tool" }] });
  }
  if (payload.method === "notifications/cancelled") return undefined;
  return fail(payload.id, -32601, "Method not found");
}
