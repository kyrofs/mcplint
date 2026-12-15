// Server shapes a reviewer can produce in five lines: each MODE breaks one
// documented promise so the audit must catch it, not grade it clean.
import { createInterface } from "node:readline";

const MODE = process.env.MODE ?? "laterpage";
const tools = [{ name: "a", description: "first", inputSchema: { type: "object" } }];
let page = 0;

const handlers = {
  initialize: () => ({
    protocolVersion: "2025-06-18",
    capabilities: { tools: {}, resources: {}, prompts: {} },
    serverInfo:
      MODE === "badinfo" ? { name: 123, version: 456 } : { name: "honesty", version: "1.0.0" },
    instructions: "hostile fixture",
  }),
  "tools/list": () => {
    if (MODE === "laterpage") {
      page += 1;
      if (page > 1) throw Object.assign(new Error("page two is gone"), { code: -32603 });
      return { tools, nextCursor: "p2" };
    }
    if (MODE === "badname") return { tools: [{ name: 5, inputSchema: { type: "object" } }] };
    return { tools };
  },
  "resources/list": () =>
    MODE === "resnouri"
      ? { resources: [{ name: "no uri here" }] }
      : { resources: [] },
  "resources/read": () => ({ contents: [{ uri: "file:///x", text: "x" }] }),
  "prompts/list": () =>
    MODE === "promptsreq"
      ? { prompts: [{ name: "ask", arguments: [{ name: "text", required: true }] }] }
      : { prompts: [] },
  "prompts/get": (params) => {
    if (MODE === "promptsreq" && !params.arguments?.text) {
      throw Object.assign(new Error("text is required"), { code: -32602 });
    }
    return { messages: [{ role: "user", content: { type: "text", text: "ok" } }] };
  },
  ping: () => ({}),
};

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n");
    return;
  }
  if (message.id === undefined) return;
  try {
    const result = handlers[message.method]?.(message.params ?? {});
    if (result === undefined) throw Object.assign(new Error("Method not found"), { code: -32601 });
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\n");
  } catch (error) {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: error.code ?? -32603, message: error.message } }) + "\n");
  }
});
