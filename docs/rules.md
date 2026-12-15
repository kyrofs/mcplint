# Rules

Every finding carries a stable id. `mcplint --explain <RULE>` prints the same title from the CLI,
and SARIF output links each result to the matching section here.

<a id="mcp001"></a>

## MCP001 — Server starts and answers initialize (and tools/list answers)

The process must start, speak JSON-RPC on stdout, and answer `initialize` before the deadline.

**Fix:** make the entrypoint executable (`#!/usr/bin/env node`), remove startup prompts, and reply to
`initialize` before doing any slow work. A server that needs credentials should start anyway and fail
the first tool call instead of the handshake.

<a id="mcp002"></a>

## MCP002 — initialize echoes the protocol version

`initialize` must return a `protocolVersion` that is a date string, and it should be the version the
client asked for.

**Fix:** return the requested version when it is one you implement; otherwise return your own newest
supported version and let the client decide whether to continue.

<a id="mcp003"></a>

## MCP003 — serverInfo names the server and its version

`serverInfo.name` and `serverInfo.version` identify the server in logs and in the client UI.

**Fix:** fill both fields; the name is what users will see in the tool list.

<a id="mcp004"></a>

## MCP004 — initialize explains how to use the server

`instructions` is the only place a model learns the server's conventions without reading every tool.

**Fix:** add a short `instructions` string: what the server is for, which tool to call first, and any
rate limits or destructive behaviour worth knowing.

<a id="mcp005"></a>

## MCP005 — stdout carries JSON-RPC only

A stray `console.log`, a progress bar, or a warning printed to stdout corrupts the stream and can
desynchronise the client.

**Fix:** log to stderr. If a dependency prints to stdout, redirect it or silence it at import time.

<a id="mcp006"></a>

## MCP006 — Advertised tools are actually listed

If `initialize` declares `capabilities.tools`, the client will call `tools/list` and expect something.
An empty answer contradicts the capability. A resources-only or prompts-only server that never
advertises tools is fine and produces no finding.

**Fix:** register the tools before answering `tools/list`, drop the `tools` capability if the server has
none, and check that discovery is not gated on an environment variable missing in the target environment.

<a id="mcp007"></a>

## MCP007 — Tool names use the 1-128 character spec alphabet

The 2025-11-25 spec says names SHOULD be 1-128 characters of ASCII letters, digits, underscore,
hyphen and dot, and SHOULD be treated as case-sensitive. Dots are legal — `admin.tools.list` is the
spec's own example. Spaces, commas and slashes are not.

**Fix:** rename with `snake_case` or `dot.case`; drop spaces, commas and slashes. Long names are legal
for the server, but see MCP009 for the 64-character cap some clients apply to `mcp__server__tool`.

<a id="mcp008"></a>

## MCP008 — Tool names are unique

Two tools with the same name make the second one unreachable and the client behaviour undefined.

**Fix:** merge the pair or rename one; grep the registry for duplicates at startup.

<a id="mcp009"></a>

## MCP009 — Composite mcp__server__tool names fit 64 chars

Clients key tools as `mcp__<server>__<tool>` and cap the result at 64 characters; longer names get
truncated or rejected.

**Fix:** shorten either the server name or the tool name; prefer short verbs (`search`, `fetch`).

<a id="mcp010"></a>

## MCP010 — Every tool explains when to use it

The description is the model's only guide for choosing a tool. Empty or two-word descriptions cause
wrong tool selection.

**Fix:** state what the tool does, what it returns, and when to prefer it over its neighbours.

<a id="mcp011"></a>

## MCP011 — inputSchema is an object schema

`inputSchema` must be a JSON Schema object with `type: "object"`. `properties` is optional: a tool that
takes no arguments legitimately uses `{"type": "object", "additionalProperties": false}`. If `properties`
is present, it must be an object — an array or a string there breaks client-side validation.

**Fix:** build the schema with `zod`/`ajv` or write it literally; omit `properties` for argument-less tools.

<a id="mcp012"></a>

## MCP012 — Every argument is described

Arguments without descriptions are guesses for the model, and guesses produce malformed calls.

**Fix:** add a `description` to every property, including obvious ones (`path`, `query`).

<a id="mcp013"></a>

## MCP013 — No required:false on a property

In JSON Schema, requiredness lives on the object as a `required` array; `required: false` inside a
property is ignored by validators and misleads readers.

**Fix:** delete the stray key; if the argument is optional, simply omit it from `required`.

<a id="mcp014"></a>

## MCP014 — inputSchema rejects unknown arguments

Without `additionalProperties: false`, typos and hallucinated arguments are accepted silently.

**Fix:** set `additionalProperties: false` and list every accepted argument in `properties`.

<a id="mcp015"></a>

## MCP015 — Defaults do not leak local paths or secrets

Default values and examples end up in the model's context and in logs; a home path leaks the machine
layout, a token leaks credentials.

**Fix:** remove machine-specific defaults; resolve paths at call time.

<a id="mcp016"></a>

## MCP016 — outputSchema declares the reply shape

`outputSchema` lets clients validate and render structured results instead of re-parsing prose.

**Fix:** declare the shape of `structuredContent` and return it alongside the text content.

<a id="mcp017"></a>

## MCP017 — Tools carry safety annotations

`readOnlyHint`, `destructiveHint`, `idempotentHint`, and `openWorldHint` tell an agent what it may do
without asking a human. A tool marked both read-only and destructive is a contradiction.

**Fix:** annotate each tool honestly; destructive tools should be rare and explicit.

<a id="mcp018"></a>

## MCP018 — ping answers

`ping` is the cheapest liveness check a client has; a server that ignores it looks dead.

**Fix:** answer `ping` with an empty result.

<a id="mcp019"></a>

## MCP019 — Unknown methods get -32601

An unknown method answered with a result confuses clients that use the error to negotiate features.

**Fix:** reply `-32601 Method not found` for anything you do not implement.

<a id="mcp020"></a>

## MCP020 — Invalid JSON gets -32700 and the server survives

A parse error must produce `-32700` and must not take the process down: clients retry after garbage.

**Fix:** wrap the line parser in a try/catch and keep reading the stream.

<a id="mcp021"></a>

## MCP021 — Unknown tools fail safely

Calling a tool that does not exist must return `isError` or a JSON-RPC error, never a normal result.

**Fix:** check the name against the registry before dispatch.

<a id="mcp022"></a>

## MCP022 — Cancellation does not kill the server

After `notifications/cancelled` the server must keep serving: the client cancels one call, not the
session.

**Fix:** make long operations abortable per request, and never call `process.exit` from a handler.

<a id="mcp023"></a>

## MCP023 — Pagination cursors terminate

`tools/list` with a cursor must eventually return an empty or absent `nextCursor`; a repeating cursor
hangs clients that paginate.

**Fix:** return a cursor only when more items exist, and make it strictly advancing.

<a id="mcp024"></a>

## MCP024 — Every probe answers in time

Each request has a deadline; a missed one means the server is blocked, not merely slow. A server
that answers but whose line or body exceeds the transport cap is reported as such, not as a
timeout.

**Fix:** move blocking work off the read loop; if an operation is genuinely long, answer immediately
and stream progress.

<a id="mcp025"></a>

## MCP025 — Server stays up while being probed

A server that exits during the audit cannot be trusted with a session; the exit status is reported
with the finding.

**Fix:** find the unhandled rejection or the `process.exit` on the error path; add a top-level handler.

<a id="mcp026"></a>

## MCP026 — inputSchema validates as JSON Schema

`mcplint` walks the subset of JSON Schema that clients compile: `type`, `properties`, `required`,
`additionalProperties`, `items`, `enum`, the `oneOf/anyOf/allOf` combinators and `$ref`. A schema
with an unknown type, a `required` name repeated, a malformed `pattern`, or a nested violation is an
error. Constructs the draft allows — a property validated by `additionalProperties`, a repeated
`enum` value, an empty `minLength`/`maxLength` range — are not, because a validator accepts them.

**Fix:** run the schema through a JSON Schema validator in your own tests.

<a id="mcp027"></a>

## MCP027 — outputSchema validates as JSON Schema

When a tool declares `outputSchema`, the same subset must hold. This is a warning because an
invalid output schema degrades structured output instead of blocking the tool.

**Fix:** validate it next to `inputSchema`, and keep the reply inside the declared shape.

<a id="mcp028"></a>

## MCP028 — Resources can be listed and read

If the server advertises the `resources` capability, `mcplint` paginates `resources/list` and reads
the first URI. A list that errors, a cursor that never ends, or a `resources/read` that fails for an
advertised URI is an error; an empty catalogue is a warning, since agents then see a capability with
nothing behind it.

**Fix:** advertise `resources` only when there is something to list, and make `read` resolve every
URI the list returns.

<a id="mcp029"></a>

## MCP029 — Prompts can be listed and resolved

The same contract for the `prompts` capability: `prompts/list` must paginate and terminate, and
`prompts/get` must resolve a listed prompt with an empty arguments object.

**Fix:** validate required arguments of listed prompts, or list only prompts that need none.

<a id="mcp030"></a>

## MCP030 — Transport answers JSON-RPC

Every JSON-RPC answer must be a single 2.0 message: it carries `result` or `error`, never both and
never neither, and an error is an object with a numeric code. This holds on stdio and on Streamable
HTTP alike; on HTTP it also covers the content type (`application/json` or `text/event-stream`) and
redirects, because HTML or a redirect means the endpoint is not an MCP transport whatever the URL
says. A wrong content type, a redirect, an invalid envelope, an unsolicited reply or an answer to a
notification is MCP030; an empty or unparseable body surfaces as MCP001, because no protocol reply
exists.

**Fix:** mount the Streamable HTTP handler at the URL you advertise; do not serve the web page there.

<a id="mcp031"></a>

## MCP031 — Issued session identifier is accepted

When a server returns `Mcp-Session-Id` on `initialize`, clients send it back on every request; if the
server then rejects it (for example on `DELETE`), sessions leak and cleanup fails.

**Fix:** accept any session id you issued until it expires, and return `404` only for unknown ones.

<a id="mcp032"></a>

## MCP032 — Notifications are accepted

`notifications/initialized` is a notification: it has no id and expects no reply, but it must be
accepted (HTTP `202`). Rejecting it means the server does not implement the handshake.

**Fix:** handle notifications before the request dispatcher and never answer them with a body.
