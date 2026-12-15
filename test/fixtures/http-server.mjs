#!/usr/bin/env node
// Streamable HTTP fixture: one POST per message, JSON or SSE responses, an
// optional session header. Prints its URL on stderr so the test can connect.
import { randomUUID } from "node:crypto";
import http from "node:http";

const TOOL = {
  name: "read_file",
  description: "Read a UTF-8 text file from the workspace and return its contents.",
  inputSchema: {
    type: "object",
    properties: { path: { type: "string", description: "Absolute path." } },
    required: ["path"],
    additionalProperties: false,
  },
  outputSchema: { type: "object", properties: { contents: { type: "string" } }, required: ["contents"] },
  annotations: { readOnlyHint: true, destructiveHint: false },
};

const sessions = new Set();

function handle(message, mode) {
  switch (message.method) {
    case "initialize":
      return {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "http-fixture", version: "1.0.0" },
        instructions: "HTTP fixture. Call read_file with an absolute path.",
      };
    case "ping":
      return {};
    case "tools/list":
      return { tools: [TOOL] };
    case "tools/call":
      if (message.params?.name === TOOL.name) return { content: [{ type: "text", text: "ok" }] };
      return { isError: true, content: [{ type: "text", text: "unknown tool" }] };
    default:
      if (mode === "bad") return null;
      throw Object.assign(new Error("Method not found"), { code: -32601 });
  }
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  const mode = url.searchParams.get("mode") ?? "json";

  if (request.method === "POST" && mode === "sessionreject" && request.headers["mcp-session-id"]) {
    // The session was issued and is now refused on every request.
    response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Session not found" } }));
    return;
  }
  if (request.method === "DELETE") {
    if (mode === "delete405") {
      response.writeHead(405).end();
      return;
    }
    const session = request.headers["mcp-session-id"];
    const known = session && sessions.has(session);
    if (known) sessions.delete(session);
    response.writeHead(known ? 200 : 404).end();
    return;
  }
  if (request.method !== "POST") {
    response.writeHead(405).end();
    return;
  }

  let body = "";
  request.on("data", (chunk) => (body += chunk));
  request.on("end", () => {
    if (mode === "bad") {
      response.writeHead(200, { "content-type": "text/html" }).end("<html>not mcp</html>");
      return;
    }
    let message;
    try {
      message = JSON.parse(body);
    } catch {
      response
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }));
      return;
    }
    if (mode === "ssestatus500" && message.id !== undefined) {
      const frame = `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: handle(message, mode) })}\n\n`;
      response.writeHead(500, { "content-type": "text/event-stream" }).end(frame);
      return;
    }
    if (mode === "noid" && message.id !== undefined) {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", result: handle(message, mode) }));
      return;
    }
    if (mode === "notify200empty" && message.id === undefined) {
      response.writeHead(200).end();
      return;
    }
    if (mode === "badssedata" && message.id !== undefined) {
      const frame = "event: message\ndata: {not json\n\n";
      response.writeHead(200, { "content-type": "text/event-stream" }).end(frame);
      return;
    }
    if (mode === "notifyfail" && message.id === undefined) {
      response.writeHead(500).end("no notifications here");
      return;
    }
    if (mode === "slow") {
      // Never answers in time: exercises the per-request deadline end to end.
      setTimeout(() => {
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: {}, }));
      }, 4000);
      return;
    }
    if (mode === "stall" && message.method === "tools/call") {
      // Headers first, then silence: the abort lands in the body read, not in
      // the fetch phase, and must still be reported as a deadline.
      response.writeHead(200, { "content-type": "application/json" });
      response.write("{");
      return;
    }
    if (mode === "wrongid" && message.id !== undefined) {
      response
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ jsonrpc: "2.0", id: message.id + 100, result: {} }));
      return;
    }
    if (mode === "notifybody" && message.id === undefined) {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: null, result: {} }));
      return;
    }
    if (mode === "ctplain") {
      response
        .writeHead(200, { "content-type": "text/plain; note=json", "mcp-session-id": randomUUID() })
        .end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: {} }));
      return;
    }
    if (mode === "redirect307") {
      response.writeHead(307, { location: "/nowhere" }).end();
      return;
    }
    if (mode === "sse-nojsonrpc") {
      let payload;
      try {
        payload = { id: message.id, result: handle(message, mode) };
      } catch (error) {
        payload = { id: message.id, error: { code: error.code ?? -32603, message: error.message } };
      }
      const frame = `event: message\ndata: ${JSON.stringify(payload)}\n\n`;
      response.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": randomUUID() });
      response.end(message.id === undefined ? "" : frame);
      return;
    }
    if (mode === "sse" || mode === "crlf") {
      if (message.id === undefined) {
        response.writeHead(202).end();
        return;
      }
      const session = randomUUID();
      sessions.add(session);
      let payload;
      try {
        payload = { jsonrpc: "2.0", id: message.id, result: handle(message, mode) };
      } catch (error) {
        payload = { jsonrpc: "2.0", id: message.id, error: { code: error.code ?? -32603, message: error.message } };
      }
      const separator = mode === "crlf" ? "\r\n" : "\n";
      const frame = `event: message${separator}data: ${JSON.stringify(payload)}${separator}${separator}`;
      response.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": session });
      response.end(message.id === undefined ? "" : frame);
      return;
    }
    if (message.id === undefined) {
      response.writeHead(202).end();
      return;
    }
    let result;
    try {
      result = handle(message, mode);
    } catch (error) {
      response
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: error.code, message: error.message } }));
      return;
    }
    const headers = { "content-type": mode === "charset" ? "application/json; charset=utf-8" : "application/json" };
    if (mode === "redirect302") {
      response.writeHead(302, { location: "/mcp", "content-type": "application/json" }).end("{}");
      return;
    }
    if (message.method === "initialize") {
      const session = randomUUID();
      sessions.add(session);
      headers["mcp-session-id"] = session;
    }
    response.writeHead(200, headers).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
  });
});

server.listen(0, "127.0.0.1", () => {
  const { port } = server.address();
  process.stderr.write(`listening on http://127.0.0.1:${port}/mcp\n`);
});
