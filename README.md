# mcplint

[![ci](https://github.com/kyrofs/mcplint/actions/workflows/ci.yml/badge.svg)](https://github.com/kyrofs/mcplint/actions/workflows/ci.yml)

Lint a live MCP server from the command line.

`mcplint` spawns your MCP server (or connects to an HTTP endpoint), speaks JSON-RPC to it the way a
real client does, and reports what is broken with stable rule ids. It is meant for CI: exit `1` on
errors, print SARIF, fail the build.

```console
$ mcplint -- node server.mjs
mcplint node server.mjs
grade B  0 errors  6 warnings  5 info  4 tools, 1 page(s)
warn  MCP017  tool "search" has no annotations
        hint: declare readOnlyHint or destructiveHint so agents treat it correctly
```

## Why

MCP is the seam between a model and your tools. Unlike a compiler, the client does not validate much:
a missing argument description, an over-long tool name, or a banner printed to stdout degrades the
agent silently instead of failing the call. Static linters check a saved schema snapshot; `mcplint`
checks the server you are about to ship, including transport behaviour, error paths and cancellation.

## Install

Requires Node.js 20 or newer (exercised on 20, 22 and 24; CI runs 20, 22 and 24). No runtime dependencies.

```console
# from this checkout
node bin/mcplint.mjs -- node server.mjs

# as a dependency (not on npm yet)
npm install --save-dev github:kyrofs/mcplint
npx mcplint -- node server.mjs
```

## Usage

```console
mcplint [options] -- <command> [args...]
mcplint [options] --http <url>
```

| Option | Meaning |
|---|---|
| `--http <url>` | Probe a Streamable HTTP endpoint instead of spawning a command |
| `--format <terminal\|json\|sarif\|md\|junit>` | Output format, default `terminal` |
| `--timeout <ms>` | Per-request deadline, default `8000` |
| `--server-name <name>` | Name used for the `mcp__server__tool` length check |
| `--ignore <RULE>` | Drop a rule from the report and exit code; repeatable |
| `--baseline <file>` | Suppress findings recorded in a baseline file |
| `--write-baseline <file>` | Record current findings as a baseline and exit 0 |
| `--config <file>` | Config file, default `.mcplint.json` when present |
| `--strict` | Treat warnings as failures |
| `--quiet` | Terminal output: errors only |
| `--list-rules` | Print the rule catalogue |
| `--explain <RULE>` | Print one rule |
| `-h`, `--help` | Usage |
| `-v`, `--version` | Version |

Exit codes: `0` clean, `1` findings (or warnings with `--strict`), `2` usage error.

Examples:

```console
mcplint -- npx -y @modelcontextprotocol/server-filesystem /tmp
mcplint --format sarif -- python -m my_mcp_server > report.sarif
mcplint --timeout 3000 --strict -- node dist/server.js
mcplint --http http://127.0.0.1:8931/mcp
```

## Config and baseline

A `.mcplint.json` in the working directory (or `--config <file>`) sets defaults; CLI flags win
over the file and unknown keys fail with exit `2`.

```json
{
  "format": "sarif",
  "timeoutMs": 5000,
  "ignore": ["MCP004", "MCP016"],
  "baseline": "mcplint-baseline.json"
}
```

`--ignore MCP017` (repeatable) removes the rule from the score; the report still counts what it
suppressed. `--write-baseline <file>` records the current findings as `rule + tool + message detail` fingerprints and
`--baseline <file>` silences exactly those on later runs, so a legacy server fails the build only on
new problems.

`--format junit` emits one test case per rule for CI dashboards that consume JUnit XML.

## What it probes

1. `initialize` — does the server start, echo a protocol version, name itself, describe itself?
2. `ping` — is it alive outside the happy path?
3. `tools/list` — catalogue, unique names inside the spec alphabet, schemas, pagination that terminates.
4. `resources/list` and `resources/read` — only when the server advertises the capability.
5. `prompts/list` and `prompts/get` — only when the server advertises the capability.
6. An unknown method — must be `-32601`.
7. Invalid JSON on the wire — must produce `-32700` and the server must survive.
8. `tools/call` with an impossible tool name — must fail safely. **Real tools are never called.**
9. `notifications/cancelled` — the server must keep serving.

With `--http` the same probes run over POST: JSON replies, SSE replies and the session header are
checked. A reply with the wrong content type is MCP030; an empty or unparseable body is reported as
MCP001 (no JSON-RPC reply), which the transport cannot turn into a protocol answer.

Everything the process prints outside JSON-RPC, its exit status and its stderr tail become evidence,
not lost output.

## Rules

Full rationale and fix hints: [docs/rules.md](docs/rules.md).

| Rule | Severity | Check |
|---|---|---|
| MCP001 | error | server starts and answers `initialize`; a failed `tools/list` reports it too |
| MCP002 | error | `initialize` echoes a valid protocol version |
| MCP003 | warn | `serverInfo.name` and `version` are present |
| MCP004 | info | `initialize.instructions` present |
| MCP005 | error | stdout carries JSON-RPC only |
| MCP006 | warn | advertised `tools` capability is backed by a non-empty `tools/list` |
| MCP007 | error | tool names match `^[A-Za-z0-9_.-]{1,128}$` |
| MCP008 | error | tool names are unique |
| MCP009 | warn | `mcp__server__tool` fits 64 characters |
| MCP010 | error | every tool has a usable description |
| MCP011 | error | `inputSchema` is an object schema (properties optional) |
| MCP012 | warn | every argument is described |
| MCP013 | error | no `required:false` inside a property |
| MCP014 | info | `additionalProperties:false` is set |
| MCP015 | warn | defaults do not leak local paths or secrets |
| MCP016 | info | `outputSchema` declares the reply shape |
| MCP017 | warn | safety annotations present and not contradictory |
| MCP018 | warn | `ping` answers |
| MCP019 | error | unknown methods get `-32601` |
| MCP020 | error | invalid JSON gets `-32700` and the server survives |
| MCP021 | warn | unknown tools fail safely |
| MCP022 | warn | cancellation does not kill the server |
| MCP023 | error | pagination cursors terminate |
| MCP024 | error | every probe answers before its deadline |
| MCP025 | error | the server stays up while being probed |
| MCP026 | error | `inputSchema` validates as JSON Schema |
| MCP027 | warn | `outputSchema` validates as JSON Schema |
| MCP028 | error | advertised resources can be listed and read |
| MCP029 | error | advertised prompts can be listed and resolved |
| MCP030 | error | HTTP transport answers JSON-RPC |
| MCP031 | warn | issued session identifier is accepted |
| MCP032 | error | notifications are accepted |

## CI

```yaml
- uses: actions/setup-node@v4
  with: { node-version: 22 }
- run: npm install --no-save github:kyrofs/mcplint
- run: npx mcplint --format sarif -- node dist/server.js > mcplint.sarif
- uses: github/codeql-action/upload-sarif@v3
  if: always()
  with: { sarif_file: mcplint.sarif }
```

## Development

```console
node test/run.mjs        # fixture suite, 134 checks
node bin/mcplint.mjs -- node test/fixtures/good.mjs        # exit 0, grade A
node bin/mcplint.mjs -- node test/fixtures/badschema.mjs    # exit 1, findings
```

Fixtures live in `test/fixtures/`: `good.mjs` must stay clean; the other servers each provoke a
specific rule (schema violations, duplicates, stdout noise, a hang, a crash, a cursor loop) and
`http-server.mjs` serves the HTTP transport cases on 127.0.0.1.

## Limits

- Transports: stdio and Streamable HTTP. Authentication and OAuth flows are not probed.
- `--timeout` accepts 500 ms to 2147483647 ms; the default is 8000.
- One stdout line may be up to 4 MiB; a larger line is reported and skipped, and the request that
  follows it is still parsed. HTTP bodies and SSE streams stop at 8 MiB with a visible error.
- Not published to npm yet: install from GitHub until npm publication lands.
- The probes are behavioural, not exhaustive: a server can pass and still have wrong tool logic.
- The grade is a summary of severities, not a quality score.

MIT.
