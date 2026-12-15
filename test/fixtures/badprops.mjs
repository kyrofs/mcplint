#!/usr/bin/env node
// inputSchema whose `properties` is an array — that is not a JSON Schema
// object, so MCP011 must fire even though `type` says object.
import { dispatch, parseError, serve } from "./_lib.mjs";

const broken = {
  name: "list_items",
  title: "List items",
  description: "List the stored items with their identifiers and timestamps.",
  inputSchema: { type: "object", properties: [] },
  outputSchema: { type: "object", properties: { items: { type: "array" } } },
  annotations: { readOnlyHint: true, destructiveHint: false },
};

serve({
  message: (payload) => dispatch(payload, { tools: [broken] }),
  parseError,
});
