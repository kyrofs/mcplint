#!/usr/bin/env node
// Answers the initialized notification 400 ms late: still an answer it may not send.
import { dispatch, parseError, send, serve } from "./_lib.mjs";

serve({
  message: (payload) => {
    if (payload.method === "notifications/initialized") {
      setTimeout(() => send({ jsonrpc: "2.0", id: null, result: {} }), 400);
      return;
    }
    dispatch(payload);
  },
  parseError,
});
