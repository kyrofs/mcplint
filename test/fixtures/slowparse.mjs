#!/usr/bin/env node
// Answers the parse-error probe after 400 ms: a fixed 250 ms sleep would call
// this server broken.
import { dispatch, parseError, serve } from "./_lib.mjs";

serve({
  message: (payload) => dispatch(payload),
  parseError: () => setTimeout(parseError, 400),
});
