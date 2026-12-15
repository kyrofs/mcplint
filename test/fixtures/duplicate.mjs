#!/usr/bin/env node
// Duplicate and over-long tool names.
import { reply, serve } from "./_lib.mjs";

const base = {
  description: "Reads a file and returns its contents to the caller as plain text.",
  inputSchema: {
    type: "object",
    properties: { path: { type: "string", description: "File to read." } },
    required: ["path"],
    additionalProperties: false,
  },
};

const tools = [
  { name: "read", ...base },
  { name: "read", ...base },
  { name: "x".repeat(130), description: "Tool whose name exceeds the 128 character spec cap.", ...base },
];

serve({
  message: (payload) => {
    if (payload.method === "initialize") {
      return reply(payload.id, {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "duplicate", version: "0.0.1" },
        instructions: "Fixture with duplicate names.",
      });
    }
    if (payload.method === "ping") return reply(payload.id, {});
    if (payload.method === "tools/list") return reply(payload.id, { tools });
    if (payload.method === "notifications/initialized" || payload.method === "notifications/cancelled") return undefined;
    return reply(payload.id, { isError: true, content: [{ type: "text", text: "no" }] });
  },
});
