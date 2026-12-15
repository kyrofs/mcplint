#!/usr/bin/env node
// A well-behaved MCP server: the baseline every rule should accept.
import { dispatch, parseError, serve } from "./_lib.mjs";

serve({
  message: (payload) => dispatch(payload),
  parseError,
});
