#!/usr/bin/env node
// A server that advertises resources and prompts and serves both correctly.
import { fail, parseError, reply, serve } from "./_lib.mjs";

const RESOURCES = [
  { uri: "file:///workspace/a.txt", name: "a.txt", mimeType: "text/plain" },
  { uri: "file:///workspace/b.txt", name: "b.txt", mimeType: "text/plain" },
];

const PROMPTS = [
  {
    name: "summarize",
    description: "Ask the model to summarize the given text.",
    arguments: [{ name: "text", required: true }],
  },
];

serve({
  parseError,
  message: (payload) => {
    const params = payload.params ?? {};
    switch (payload.method) {
      case "initialize":
        return reply(payload.id, {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {}, resources: {}, prompts: {} },
          serverInfo: { name: "resources", version: "1.0.0" },
          instructions: "Fixture with resources and prompts.",
        });
      case "notifications/initialized":
        return undefined;
      case "ping":
        return reply(payload.id, {});
      case "tools/list":
        return reply(payload.id, {
          tools: [
            {
              name: "read_file",
              description: "Read a file from the workspace and return its contents.",
              inputSchema: {
                type: "object",
                properties: { path: { type: "string", description: "Path to read." } },
                required: ["path"],
                additionalProperties: false,
              },
              outputSchema: { type: "object", properties: { contents: { type: "string" } }, required: ["contents"] },
              annotations: { readOnlyHint: true, destructiveHint: false },
            },
          ],
        });
      case "tools/call":
        if (params.name === "read_file") return reply(payload.id, { content: [{ type: "text", text: "ok" }] });
        return reply(payload.id, { isError: true, content: [{ type: "text", text: "unknown tool" }] });
      case "resources/list":
        if (params.cursor === undefined) {
          return reply(payload.id, { resources: RESOURCES.slice(0, 1), nextCursor: "page-2" });
        }
        return reply(payload.id, { resources: RESOURCES.slice(1) });
      case "resources/read":
        return reply(payload.id, {
          contents: [{ uri: params.uri, mimeType: "text/plain", text: "hello" }],
        });
      case "prompts/list":
        return reply(payload.id, { prompts: PROMPTS });
      case "prompts/get":
        return reply(payload.id, {
          description: "Summarize",
          messages: [{ role: "user", content: { type: "text", text: String(params.arguments?.text ?? "hi") } }],
        });
      case "notifications/cancelled":
        return undefined;
      default:
        return fail(payload.id, -32601, "Method not found");
    }
  },
});
