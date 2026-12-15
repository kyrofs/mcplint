# Changelog

## 0.3.14 — 2026-12-15

- Fixes: `tools/list` page 2 returning `-32601` is fatal instead of truncated (MCP001);
  an oversized line counts only against requests issued after it; a fatal error still reports garbage,
  wrong JSON-RPC versions, orphan ids and a broken `notifications/initialized`; an initialize failure
  keeps the oversize count and bad-version count; HTTP JSON-RPC errors keep their numeric code.
- SSE replies with a wrong or missing id are MCP030; an unsolicited reply id is an orphan, not a
  notification violation; a rejected `notifications/cancelled` is not attributed to
  `notifications/initialized`; a non-numeric error code produces MCP030 without misleading MCP019/MCP021;
  JUnit attribute escaping strips XML noncharacters.

## 0.3.13 — 2026-12-15

- A valid reply line above 4 MiB is skipped whole and reported as MCP005, also when it ends the
  audit: the server is no longer blamed for a reply it sent. The bytes of the skipped line are
  dropped until its newline instead of being parsed as garbage.
- The notification deadline follows `--timeout`; JUnit keeps astral characters and strips the whole
  noncharacter range; an HTTP reply with the wrong id is MCP030, not "no answer"; the last stderr
  line is attached to a fatal MCP001; markdown counts use singular/plural.

## 0.3.12 — 2026-12-15

- A late notification answer waits for the reply instead of sampling 250 ms, so a 0.8–1.2 s answer
  is caught; a reply to a request this client issued is an orphan, not a notification answer.
- HTTP replies that carry both/neither/`error:null` are MCP030; the malshaped envelope no longer
  disappears when `--ignore MCP020`, and a slow liveness ping is not a malformed-JSON finding.
- Identical findings from several probes collapse to one; a non-404 rejection no longer claims the
  session died (MCP031); JUnit keeps valid Unicode message text; `--quiet --strict` no longer prints
  "no errors" while failing; schema nesting above 512 levels is reported, not silently skipped.

## 0.3.11 — 2026-12-15

- A reply must carry exactly one of `result` and `error`; `error: null`, non-object errors, and replies carrying both or neither are MCP030 violations.
- An HTTP body read error is reported as a transport failure, not as a timeout (MCP024).
- A legal catalogue longer than 50 pages is no longer flagged as non-paginating: the limit is 1000 pages and reaching it is reported separately.
- `serverInfo.name` is no longer held to the tool-name grammar.
- Schema checking runs alongside MCP011, accepts draft-07 array `items`, and MCP021/MCP022 are not reported after exit.
- A late notification answer is checked once; duplicate MCP024 findings collapse; a server that closes stdin fails fast as MCP025; a malformed or oversized line gives MCP005/MCP030 without losing the next request.
- Markdown table cells escape brackets so messages cannot inject links.
- Test suite: 134 checks.

## 0.3.10 — 2026-12-15

- Draft-2020-12-legal schemas are no longer MCP026: a property validated by `additionalProperties`, a repeated `enum` value and an empty length range all pass.
- A stdout line is refused by its own length, so a valid line of exactly 4 MiB is parsed even when another line follows in the same chunk.
- A delayed notification reply (500 ms) is MCP032: any id the client never sent, or any answer to a notification, is reported.
- `error: null` is rejected as a malformed error object instead of resolving as success.
- An HTTP body read error is not reported as a timeout.
- `--strict` JUnit runs put a `<failure>` element under every failing warning, matching the exit code.

## 0.3.9

- Legal draft-2020-12 schemas no longer fail MCP026 (`required` via `additionalProperties`, duplicate enum values, unsatisfiable ranges).
- The page cap moved to 50: an 11-page catalogue is linted instead of blamed, only a cursor that never ends is MCP023.
- A valid line above 4 MiB is reported as such and the following line is parsed, instead of a phantom timeout.
- A notification answered with a result is MCP032 on stdio too; prompts with required arguments are still probed.

## 0.3.8

- Any `tools/list` page failure is fatal, not only the first: a catalogue truncated by a 500 no longer grades B.
- A first resource without a `uri` is `MCP028`, not a silent skip; prompts with required arguments are not probed with empty `arguments`.
- Streamable HTTP honesty: non-2xx `text/event-stream` is `MCP030`; replies without an `id` (or with a different one) are `MCP030`; notifications answered by anything but `202` are `MCP032`; a malformed `data:` frame is `MCP030`; a `DELETE` timeout is `MCP031`.
- `serverInfo.name` must be a string (`MCP003`, error); a non-string tool name is `MCP007` instead of a coerced value.
- JUnit `failures` counts only error-severity findings and matches the CLI exit code.
- stderr is capped at 1 MB and 16 KB per line; `data: null` frames cannot crash the reader; `MCP015` covers `/root`, `/etc`, `/tmp`, `/var` and `file://`.
- Fixtures `honesty.mjs` and four new HTTP modes; 130 checks.

## 0.3.7

- HTTP and stdio findings are honest about the envelope: a jsonrpc 1.0 reply is MCP005, a rejected `notifications/initialized` is MCP032, and a charset parameter no longer turns `application/json` into a foreign media type.
- A redirect on POST is MCP030, so a 302 cannot pass as a healthy transport.
- `close()` walks the process tree from /proc before signalling, so a `setsid` grandchild dies with the server instead of surviving the audit.
- `sarifUri` resolves a bare relative script that exists in the audit's cwd.
- The 4 MiB stdin line limit survives the newline that ends it; one overlong line yields one -32600.
- Fixtures for `v10`, `notifyerr`, `charset` and `redirect302` back the new tests; suite is 110 checks.

## 0.3.6 — 2026-12-15

Correctness pass:

- A response with a wrong JSON-RPC version is MCP005 and a rejection of notifications/initialized
  is MCP032, not an orphan; a reply carrying both or neither of result/error is MCP030.
- An SSE event that is not a JSON-RPC 2.0 message is MCP030, and the content type must be exactly
  application/json or text/event-stream (text/plain; note=json no longer passes).
- A 3xx redirect is MCP030: the endpoint is not an MCP transport.
- A rejected Mcp-Session-Id is MCP031 on any non-ok response, not only 404/410.
- A tools/list page after the first that fails is fatal instead of being truncated; resources and
  prompts pages likewise record the failure.
- An empty schema type array is reported; annotations isError must be the boolean true.
- SIGTERM and SIGKILL reach the whole process group even after the child exited.
## 0.3.5 — 2026-12-15

Correctness pass:

- Schema and default walkers thread a depth budget through every branch; a 3000-level schema or 8000-level array reports instead of overflowing the stack.
- Garbage stdout is capped (100 lines / 256 KiB) and a line over 4 MiB is reported and skipped with a resync to the next newline, so a valid 1.5 MB `tools/list` is parsed.
- HTTP bodies and SSE streams stop at 8 MiB with a visible error.
- The `-32700` probe polls for the reply up to 1 s instead of sleeping 250 ms, so a server answering at 400 ms is not called broken.
- Terminal, markdown and JUnit strip C1 controls, U+2028/U+2029 and U+FFFE/U+FFFF; markdown escapes `<`, `>` and `&`.
- SARIF URIs come from `pathToFileURL`, so spaces and `#` survive; the server file wins over the interpreter.
- SIGINT/SIGTERM close the detached server group; `required` names are checked on own properties only; `MCP017` demands at least one boolean hint.

## 0.3.4 — 2026-12-15

Correctness pass:

- A server that dies mid-audit fails fast: probes stop immediately (no invented `MCP024`, one `MCP025`).
- Pagination that never ends is reported (`MCP023`) instead of being silently truncated at 10 pages.
- `prompts/get` sends only declared required arguments; a prompt that demands an argument it declared
  optional is a schema gap, not a broken prompt (`MCP029` no longer fires).
- `MCP017` fails on an empty annotations object: `{}` declares nothing.
- Junit failure text keeps newlines and escapes metacharacters.

## 0.3.3 — 2026-12-15

Correctness pass:

- HTTP body reads share the probe deadline: a server that sends headers and stalls lands in `MCP024`.
- A `Mcp-Session-Id` issued then rejected on a later POST is `MCP031`, not a generic failure.
- Baselines key on rule, tool and a normalized message detail, so a new instance of a known rule fails.
- Report text strips control bytes including CR and LF; SARIF points at the server file, not the interpreter.
- Schema validation is depth-limited (128) and no longer crashes on deeply nested schemas.

## 0.3.2 — 2026-12-15

Correctness pass:

- Every probe uses the configured deadline (`--timeout`); HTTP deadlines land in `MCP024` and are
  reported even when the handshake fails.
- A server that answers `-32601` to `tools/list` is prompts-only, not broken: no `MCP001` unless
  initialize advertised tools.
- HTTP transport verifies the reply `id` and the JSON-RPC 2.0 envelope, tracks every response
  content type, and flags a notification answered with a body (`MCP032`).
- `--format sarif` emits a real artifact URI in `--http` mode instead of `null`.
- `MCP023` also covers prompts pagination; `MCP011` accepts type unions containing `object` and a
  `$ref`/`allOf` root; documentation checks walk nested argument objects.
- `MCP026` compiles `pattern` and `patternProperties` keys, reports duplicate enum values/required
  names and inverted `minLength`/`maximum` bounds.
- A baseline named in the config resolves relative to the config file; `--write-baseline` records
  the current findings, not the ones the previous baseline hid.
- `--explain` prints the rationale from `docs/rules.md`; `docs/` ships in the package; terminal
  summary pluralizes counts.

## 0.3.1 — 2026-12-15

Correctness fixes:

- client: server-initiated methods are dispatched before pending ids, so a server reusing id 1 no longer resolves `initialize` as undefined (false MCP002/MCP003/MCP004); POSIX runs in its own process group and `close()` kills the group, so wrapper grandchildren cannot outlive the audit.
- http: CRLF event streams split correctly; one header builder serves POST, raw bodies and DELETE; SSE bodies are streamed until the matching id arrives; timeouts are typed and reach MCP024; DELETE 405 is accepted (a server may refuse it) instead of counted as a session rejection.
- schema: the accepted keyword set covers the draft-07 keywords real servers use (uniqueItems, multipleOf, exclusiveMinimum/Maximum, $comment, if/then/else, dependentSchemas, prefixItems, …); unknown keywords are annotations, not errors; boolean schemas are legal.
- rules: MCP011 accepts `["object","null"]`; MCP012/013 skip boolean property schemas; MCP002 stops warning about older revisions we know; MCP015 catches `sk-ant-`, `AKIA`, `xoxb-`, `github_pat_` and `Bearer` tokens.
- report: every server string is stripped of ANSI escapes, control bytes, CR and LF before terminal, markdown and junit output; the HTTP header shows the URL instead of `null`.
- resources and prompts are paginated the way `tools/list` is; a later request failure no longer re-fetches page one.
- docs: `#mcpNNN` anchors exist, so SARIF `helpUri` resolves; `--http` rejects non-http(s) URLs with exit 2; the CI SARIF step parses the file it uploads.
- tests: 65 → 69 (CRLF SSE, DELETE 405, rejected notification, --strict escalation).

## 0.3.0

- Probe Streamable HTTP endpoints with `--http <url>`: JSON and SSE replies, session header
  (MCP030–MCP032).
- Validate `inputSchema` and `outputSchema` against the JSON Schema subset clients compile
  (MCP026, MCP027).
- Probe advertised resources and prompts: list, paginate, read and resolve (MCP028, MCP029).
- Align tool-name and schema rules with the 2025-11-25 MCP specification: dots are legal, names up
  to 128 characters, `properties` optional for argument-less tools, MCP006 gated on the capability
  (0.2.1).
- README rebuilt without the duplicated rules table.

## 0.2.2

- New rules MCP026/MCP027 validate `inputSchema` and `outputSchema` against the JSON Schema subset
  clients actually compile, out of the box and with no dependency.
- New rules MCP028/MCP029 probe `resources/list`, `resources/read`, `prompts/list` and
  `prompts/get` when the server advertises those capabilities.
- Four new fixtures (schemas, resources, badresources, badprompts); suite 54 → 61 checks.

## 0.2.1 — 2026-12-15

Spec-conformance fixes (MCP 2025-11-25):

- MCP007: names accept 1–128 characters from `[A-Za-z0-9_.-]` instead of `[A-Za-z0-9_-]{1,64}`; `admin.tools.list` is a legal name and no longer a false positive.
- MCP011: `properties` is optional, so argument-less tools declaring `{"type":"object","additionalProperties":false}` pass; an array or scalar `properties` is still an error.
- MCP006: downgraded to a warning and only fires when `initialize` advertises `capabilities.tools` but `tools/list` is empty; resources-only servers are clean.
- Fixtures `specnames.mjs`, `notools.mjs`, `badprops.mjs`; suite 54 checks.

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[semantic versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-15

### Added

- `.mcplint.json` config file and `--config <file>`: `format`, `timeoutMs`, `serverName`,
  `strict`, `quiet`, `ignore`, `baseline`; CLI flags override the file, unknown keys fail with
  exit `2`.
- `--ignore <RULE>` (repeatable) and baseline files: `--write-baseline <file>` records findings
  as `rule + tool` fingerprints, `--baseline <file>` suppresses them; reports show the
  suppressed count.
- JUnit XML output (`--format junit`), one test case per rule.
- `docs/rules.md` with rationale and fix hints for all 25 rules; SARIF rules carry `name` and
  `helpUri` pointing at it.

### Changed

- `--version` and the SARIF driver version now read `package.json` instead of a hardcoded string.
- Suite grew from 30 to 49 checks.

## [0.1.0] - 2026-12-12

### Added

- `mcplint` CLI: spawns a live MCP server over stdio and audits it as a client
  would, with stable rule ids `MCP001`–`MCP025`.
- Audits: protocol version echo, server info, instructions, stdout purity,
  tool metadata, argument descriptions, secrets in defaults, output schemas,
  annotations, ping, unknown-method and parse-error handling, unknown-tool
  failure, cancellation survival, cursor loops, deadlines and clean exit.
- Reports: terminal, JSON, SARIF 2.1.0 and Markdown, plus `--strict`, `--quiet`,
  `--explain <RULE>` and `--list-rules`.
- Fixture suite (`test/run.mjs`, 30 checks) covering a clean server and six
  broken ones: bad schema, duplicate names, stdout noise, cursor loop, hang and
  crash.
- GitHub Actions matrix on ubuntu/macos/windows with Node 20 and 22.

