#!/usr/bin/env node
// A server that answers with jsonrpc "1.0": the transport is not MCP.
import { INIT, TOOL } from "./_lib.mjs";

const send = (payload) => process.stdout.write(JSON.stringify(payload) + "\n");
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
      send({ jsonrpc: "1.0", id: null, error: { code: -32700, message: "Parse error" } });
      continue;
    }
    if (payload.id === undefined) continue;
    const result =
      payload.method === "initialize"
        ? INIT
        : payload.method === "tools/list"
          ? { tools: [TOOL] }
          : payload.method === "ping"
            ? {}
            : null;
    if (result) send({ jsonrpc: "1.0", id: payload.id, result });
    else send({ jsonrpc: "1.0", id: payload.id, error: { code: -32601, message: "Method not found" } });
  }
});
process.stdin.on("end", () => process.exit(0));
