#!/usr/bin/env node
// Names and schemas that the 2025-11-25 spec allows but a naive linter rejects:
// dotted tool names and a tool that takes no arguments.
import { dispatch, parseError, serve } from "./_lib.mjs";

const dotted = {
  name: "admin.tools.list",
  title: "List tools",
  description: "List the tools this server exposes, for admins debugging routing.",
  inputSchema: {
    type: "object",
    properties: { limit: { type: "integer", description: "Maximum number of tools to return." } },
    additionalProperties: false,
  },
  outputSchema: { type: "object", properties: { names: { type: "array" } } },
  annotations: { readOnlyHint: true, destructiveHint: false },
};

const argumentless = {
  name: "clear_cache",
  title: "Clear cache",
  description: "Drop every cached response so the next call goes to the backend.",
  inputSchema: { type: "object", additionalProperties: false },
  outputSchema: { type: "object", properties: { cleared: { type: "boolean" } } },
  annotations: { readOnlyHint: false, destructiveHint: true },
};

serve({
  message: (payload) => dispatch(payload, { tools: [dotted, argumentless] }),
  parseError,
});
