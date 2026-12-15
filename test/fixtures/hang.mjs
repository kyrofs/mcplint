#!/usr/bin/env node
// Accepts the connection, reads nothing, never answers: the client must time out.
setInterval(() => {}, 1 << 30);
