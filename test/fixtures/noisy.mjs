#!/usr/bin/env node
// Writes a banner to stdout before the protocol stream — the classic mistake.
import { dispatch, serve } from "./_lib.mjs";

process.stdout.write("booting fixture server...\n");
process.stdout.write('{"not":"jsonrpc"}\n');

serve({ message: (payload) => dispatch(payload) });
