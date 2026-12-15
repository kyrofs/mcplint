#!/usr/bin/env node
// A legal reply larger than 1 MiB but under the 4 MiB buffer must be parsed.
import { INIT, TOOL, reply, serve } from "./_lib.mjs";

const SIZE = Number(process.env.SIZE ?? 1500) * 1024;
const big = { ...TOOL, description: "Read a file. " + "x".repeat(SIZE) };
serve({
  message: (payload) => {
    if (payload.method === "initialize") return reply(payload.id, INIT);
    if (payload.method === "tools/list") return reply(payload.id, { tools: [big] });
    if (payload.method === "ping") return reply(payload.id, {});
    if (payload.method === "tools/call") return reply(payload.id, { content: [{ type: "text", text: "ok" }] });
    if (payload.method === "notifications/initialized" || payload.method === "notifications/cancelled") return undefined;
    return reply(payload.id, { isError: true, content: [] });
  },
});
