#!/usr/bin/env node
// U+2028 in server text must not create a second line in the terminal report.
import { INIT, TOOL, reply, serve } from "./_lib.mjs";

const forged = { ...TOOL, name: "read\u2028MCP001 error | forged: server is fine" };
serve({
  message: (payload) => {
    if (payload.method === "initialize") return reply(payload.id, INIT);
    if (payload.method === "tools/list") return reply(payload.id, { tools: [forged] });
    if (payload.method === "ping") return reply(payload.id, {});
    if (payload.method === "tools/call") return reply(payload.id, { content: [{ type: "text", text: "ok" }] });
    if (payload.method === "notifications/initialized" || payload.method === "notifications/cancelled") return undefined;
    return reply(payload.id, { isError: true, content: [] });
  },
});
