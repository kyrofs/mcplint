#!/usr/bin/env node
// tools/list that never gets to the last page.
import { reply, serve, TOOL } from "./_lib.mjs";

serve({
  message: (payload) => {
    if (payload.method === "initialize") {
      return reply(payload.id, {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "cursor-loop", version: "0.0.1" },
        instructions: "Always returns the same nextCursor.",
      });
    }
    if (payload.method === "ping") return reply(payload.id, {});
    if (payload.method === "tools/list") return reply(payload.id, { tools: [TOOL], nextCursor: "same-cursor" });
    if (payload.method === "notifications/initialized" || payload.method === "notifications/cancelled") return undefined;
    if (payload.method === "tools/call") return reply(payload.id, { content: [{ type: "text", text: "ok" }] });
    return reply(payload.id, {});
  },
});
