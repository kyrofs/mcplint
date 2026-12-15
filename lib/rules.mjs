import { validateSchema } from "./schema.mjs";

const SEVERITY_ORDER = { error: 0, warn: 1, info: 2 };

// The transport contract names two media types; a parameter such as charset
// does not change the type, so compare the essence before deciding.
function isMcpMediaType(value) {
  const media = String(value ?? "").split(";")[0].trim().toLowerCase();
  return media === "application/json" || media === "text/event-stream";
}

export const RULES = {
  MCP001: { title: "Server starts and answers initialize", severity: "error" },
  MCP002: { title: "initialize echoes the protocol version", severity: "error" },
  MCP003: { title: "serverInfo names the server and its version", severity: "warn" },
  MCP004: { title: "initialize explains how to use the server", severity: "info" },
  MCP005: { title: "stdout carries JSON-RPC only", severity: "error" },
  MCP006: { title: "Advertised tools are actually listed", severity: "warn" },
  MCP007: { title: "Tool names use the 1-128 character spec alphabet", severity: "error" },
  MCP008: { title: "Tool names are unique", severity: "error" },
  MCP009: { title: "Composite mcp__server__tool names fit 64 chars", severity: "warn" },
  MCP010: { title: "Every tool explains when to use it", severity: "error" },
  MCP011: { title: "inputSchema is an object schema", severity: "error" },
  MCP012: { title: "Every argument is described", severity: "warn" },
  MCP013: { title: "No required:false on a property", severity: "error" },
  MCP014: { title: "inputSchema rejects unknown arguments", severity: "info" },
  MCP015: { title: "Defaults do not leak local paths or secrets", severity: "warn" },
  MCP016: { title: "outputSchema declares the reply shape", severity: "info" },
  MCP017: { title: "Tools carry safety annotations", severity: "warn" },
  MCP018: { title: "ping answers", severity: "warn" },
  MCP019: { title: "Unknown methods get -32601", severity: "error" },
  MCP020: { title: "Invalid JSON gets -32700 and the server survives", severity: "error" },
  MCP021: { title: "Unknown tools fail safely", severity: "warn" },
  MCP022: { title: "Cancellation does not kill the server", severity: "warn" },
  MCP023: { title: "Pagination cursors terminate", severity: "error" },
  MCP024: { title: "Every probe answers in time", severity: "error" },
  MCP025: { title: "Server stays up while being probed", severity: "error" },
  MCP026: { title: "inputSchema validates as JSON Schema", severity: "error" },
  MCP027: { title: "outputSchema validates as JSON Schema", severity: "warn" },
  MCP028: { title: "Advertised resources can be listed and read", severity: "error" },
  MCP029: { title: "Advertised prompts can be listed and resolved", severity: "error" },
  MCP030: { title: "Transport answers well-formed JSON-RPC", severity: "error" },
  MCP031: { title: "Issued session identifier is accepted", severity: "warn" },
  MCP032: { title: "Notifications are accepted", severity: "error" },
};

// Spec 2025-11-25: 1-128 chars, letters, digits, underscore, hyphen, dot.
const NAME_PATTERN = /^[A-Za-z0-9_.-]{1,128}$/;
const VERSION_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const KNOWN_PROTOCOLS = ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"];

const SECRET_PATTERN =
  /(sk-ant-[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|xox[bap]-[A-Za-z0-9-]{10,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|Bearer\s+[A-Za-z0-9._-]{20,}|BEGIN [A-Z ]*PRIVATE KEY|password\s*=\s*\S+)/i;
const PATH_PATTERN = /(^|\s)(\/home\/|\/root\/|\/Users\/|\/etc\/|\/tmp\/|\/var\/|file:\/\/|[A-Z]:\\Users\\)/;

const finding = (rule, message, { severity = RULES[rule].severity, tool = null, hint = null } = {}) => ({
  rule,
  severity,
  message,
  tool,
  hint,
});

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function schemaProperties(tool) {
  const schema = tool?.inputSchema;
  if (!isObject(schema) || !isObject(schema.properties)) return [];
  // Nested objects carry arguments too: an undocumented inner field is the
  // same defect as an undocumented top-level one.
  const found = [];
  const visit = (node, prefix, depth = 0) => {
    if (!isObject(node) || !isObject(node.properties)) return;
    // A self-referencing or absurdly deep schema must not end the program.
    if (depth > 64) return;
    for (const [name, value] of Object.entries(node.properties)) {
      const path = prefix ? `${prefix}.${name}` : name;
      found.push({ name: path, value });
      visit(value, path, depth + 1);
    }
  };
  visit(schema, "", 0);
  return found;
}

function defaultsOf(schema) {
  const found = [];
  const visit = (node, depth = 0) => {
    if (depth > 64) return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child, depth + 1);
      return;
    }
    if (!isObject(node)) return;
    if (node.default !== undefined) found.push(node.default);
    if (Array.isArray(node.examples)) found.push(...node.examples);
    for (const value of Object.values(node)) visit(value, depth + 1);
  };
  visit(schema);
  return found;
}

export function evaluate(evidence) {
  const findings = [];
  const push = (rule, message, extra) => findings.push(finding(rule, message, extra));

  if (evidence.fatal) {
    const contentType = String(evidence.http?.contentType ?? "");
    if (
      evidence.http?.badEnvelope ||
      evidence.http?.redirect ||
      (evidence.http?.postStatus != null && !isMcpMediaType(contentType))
    ) {
      push("MCP030", evidence.http.redirect
        ? `POST answered ${evidence.http.redirect} redirect: the endpoint is not an MCP transport`
        : evidence.http.badEnvelope
          ? `POST answered ${evidence.http.postStatus}: ${evidence.http.badEnvelope}`
          : `POST answered ${evidence.http.postStatus} with content-type "${contentType}"`);
    } else if (evidence.http && /json-rpc|envelope|response id|reply id/i.test(String(evidence.fatal))) {
      // An SSE stream that answers with the wrong id is an envelope defect, not
      // a server that said nothing.
      push("MCP030", `Transport answers JSON-RPC: ${evidence.fatal}`);
    } else if (!/reply line exceeded 4 MiB and was skipped/.test(String(evidence.fatal))) {
      const tail = (evidence.stderrTail ?? []).filter(Boolean).at(-1);
      push("MCP001", tail ? `${evidence.fatal} (last stderr: ${String(tail).slice(0, 200)})` : evidence.fatal);
    }
    if (evidence.oversizeLines > 0) {
      push("MCP005", `${evidence.oversizeLines} reply line(s) exceeded the 4 MiB cap and were not audited`);
    }
    for (const issue of evidence.protocolErrors ?? []) {
      push("MCP030", `JSON-RPC envelope: ${issue}`);
    }
    for (const timeout of evidence.timeouts ?? []) {
      // An oversized reply is already reported by MCP005; calling it a timeout
      // would blame a server that answered.
      if (!timeout.oversize) push("MCP024", `${timeout.method} exceeded its deadline (${timeout.ms} ms)`);
    }
    if (evidence.exit) push("MCP025", `server exited while starting: ${JSON.stringify(evidence.exit)}`);
    // A session rejected mid-audit is still a finding even when the audit
    // stopped at the first fatal error.
    if (evidence.http?.sessionIssued && evidence.http?.sessionRejected) {
      push("MCP031", "server issued a Mcp-Session-Id and then rejected it");
    }
    // Evidence collected before the fatal error is still a finding.
    if ((evidence.garbage ?? []).length > 0) {
      push("MCP005", `${evidence.garbage.length} non-JSON line(s) on stdout, first: ${JSON.stringify(evidence.garbage[0])}`, {
        hint: "log to stderr; stdout is the JSON-RPC stream",
      });
    }
    if (evidence.badVersion > 0) {
      push("MCP005", `${evidence.badVersion} response(s) used a JSON-RPC version other than 2.0`);
    }
    const fatalUnsolicited = new Set();
    for (const orphan of evidence.orphans ?? []) {
      if (orphan.error?.code === -32700) continue;
      if (orphan.id === null || orphan.id === undefined || orphan.id === "mcplint-broken") continue;
      const key = JSON.stringify(orphan.id);
      if (fatalUnsolicited.has(key)) continue;
      fatalUnsolicited.add(key);
      push("MCP030", `reply with id ${key} does not match any outstanding request`);
    }
    if (evidence.notifyError) {
      push("MCP032", `notifications/initialized failed: ${evidence.notifyError}`);
    }
    return findings.sort(bySeverity);
  }

  const negotiated = evidence.init?.value?.protocolVersion;
  if (!negotiated) {
    push("MCP002", "initialize reply has no protocolVersion");
  } else if (!VERSION_PATTERN.test(String(negotiated))) {
    push("MCP002", `protocolVersion "${negotiated}" is not a date string`);
  } else if (negotiated !== evidence.requestedVersion && !KNOWN_PROTOCOLS.includes(String(negotiated))) {
    // An older revision we know is a legal answer; an unknown one is a warning.
    push("MCP002", `server negotiated ${negotiated}, client asked ${evidence.requestedVersion}`, {
      severity: "warn",
      hint: "clients accept older versions only if they understand them",
    });
  }

  const info = evidence.init?.value?.serverInfo ?? {};
  if (typeof info.name !== "string" || info.name.trim() === "") push("MCP003", "serverInfo.name is missing or not a string", { severity: "error" });
  // serverInfo.name is a free-form display name; the tool-name alphabet does
  // not apply to it.
  else if (/[\u0000-\u001f\u007f]/.test(info.name)) push("MCP003", "serverInfo.name contains control characters", { severity: "warn" });
  if (typeof info.version !== "string" || info.version === "") push("MCP003", "serverInfo.version is missing or not a string", { severity: "warn" });
  if (!evidence.init?.value?.instructions) {
    push("MCP004", "initialize has no instructions for the model", { severity: "info" });
  }

  if (evidence.garbage.length > 0) {
    push("MCP005", `${evidence.garbage.length} non-JSON line(s) on stdout, first: ${JSON.stringify(evidence.garbage[0])}`, {
      hint: "log to stderr; stdout is the JSON-RPC stream",
    });
  }
  if (evidence.badVersion > 0) {
    push("MCP005", `${evidence.badVersion} response(s) used a JSON-RPC version other than 2.0`);
  }
  if (evidence.oversizeLines > 0) {
    push("MCP005", `${evidence.oversizeLines} reply line(s) exceeded the 4 MiB cap and were not audited`, {
      hint: "paginate large lists instead of one oversized line",
    });
  }
  for (const issue of evidence.protocolErrors ?? []) {
    push("MCP030", `JSON-RPC envelope: ${issue}`);
  }
  const unsolicited = new Set();
  for (const orphan of evidence.orphans ?? []) {
    if (orphan.error?.code === -32700) continue;
    if (orphan.id === null || orphan.id === undefined || orphan.id === "mcplint-broken") continue;
    const key = JSON.stringify(orphan.id);
    if (unsolicited.has(key)) continue;
    unsolicited.add(key);
    push("MCP030", `reply with id ${key} does not match any outstanding request`);
  }

  // A resources-only or prompts-only server is legitimate: report an empty
  // catalogue only when initialize advertised the tools capability.
  if (evidence.tools.length === 0 && isObject(evidence.init?.value?.capabilities?.tools)) {
    push("MCP006", "initialize advertises the tools capability but tools/list returned no tools", {
      hint: "drop capabilities.tools or expose the tools",
    });
  }

  const compositeName = evidence.serverName ?? info.name ?? "server";
  for (const tool of evidence.tools) {
    const name = typeof tool?.name === "string" ? tool.name : JSON.stringify(tool?.name ?? null);
    if (typeof tool?.name !== "string") {
      push("MCP007", `tool name ${name} is not a string`, { tool: name });
    } else if (!NAME_PATTERN.test(name)) {
      push("MCP007", `tool name "${name}" breaks ${NAME_PATTERN}`, { tool: name });
    }
    const composite = `mcp__${compositeName}__${name}`;
    if (composite.length > 64) {
      push("MCP009", `client-visible name "${composite}" is ${composite.length} chars`, {
        tool: name,
        hint: "clients key tools by mcp__server__tool and cap it at 64",
      });
    }
    const description = typeof tool?.description === "string" ? tool.description.trim() : "";
    if (!description) {
      push("MCP010", `tool "${name}" has no description`);
    } else if (description.length < 20) {
      push("MCP010", `tool "${name}" description is ${description.length} chars — too terse for a model`, {
        tool: name,
        severity: "warn",
      });
    }
    const schema = tool?.inputSchema;
    // properties is optional: an argument-less tool is {"type":"object"} with
    // additionalProperties:false, which the spec allows.
    const propertiesValid = schema?.properties === undefined || isObject(schema.properties);
    const typeIsObject =
      schema?.type === "object" ||
      (Array.isArray(schema?.type) && schema.type.includes("object")) ||
      // A referenced or composed root carries its type elsewhere; the probe of
      // properties and the schema validator cover it instead.
      (schema?.type === undefined && (schema?.$ref !== undefined || Array.isArray(schema?.allOf)));
    if (!isObject(schema) || !typeIsObject || !propertiesValid) {
      push("MCP011", `tool "${name}" inputSchema is not an object schema`, { tool: name });
    } else {
      for (const { name: arg, value } of schemaProperties(tool)) {
        if (isObject(value) && value.required === false) {
          push("MCP013", `tool "${name}" argument "${arg}" carries required:false inside properties`, {
            tool: name,
            hint: "required belongs to the object schema, as an array of names",
          });
        }
        // A boolean schema (true/false) carries no description by design.
        if (typeof value === "boolean") continue;
        if (!isObject(value) || !value.description) {
          push("MCP012", `tool "${name}" argument "${arg}" has no description`, { tool: name });
        }
      }
      if (schema.additionalProperties !== false) {
        push("MCP014", `tool "${name}" does not set additionalProperties:false`, { tool: name });
      }
      for (const value of defaultsOf(schema)) {
        if (typeof value !== "string") continue;
        if (SECRET_PATTERN.test(value)) {
          push("MCP015", `tool "${name}" default looks like a secret`, { tool: name });
        } else if (PATH_PATTERN.test(value)) {
          push("MCP015", `tool "${name}" default contains a local path: ${JSON.stringify(value)}`, { tool: name });
        }
      }
    }
    if (isObject(schema)) {
      for (const issue of validateSchema(schema, `tool "${name}" inputSchema`)) {
        push("MCP026", issue, { tool: name });
      }
    }
    if (!isObject(tool?.outputSchema)) {
      push("MCP016", `tool "${name}" has no outputSchema`, { tool: name });
    } else {
      for (const issue of validateSchema(tool.outputSchema, `tool "${name}" outputSchema`)) {
        push("MCP027", issue, { tool: name });
      }
    }
    const annotations = tool?.annotations;
    const hints = ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"];
    // A title is presentation, not a safety statement: without at least one
    // hint the annotation block says nothing a client can act on.
    if (!isObject(annotations) || !hints.some((hint) => typeof annotations[hint] === "boolean")) {
      push("MCP017", `tool "${name}" has no annotations`, {
        tool: name,
        hint: "declare readOnlyHint or destructiveHint so agents treat it correctly",
      });
    } else if (annotations.readOnlyHint === true && annotations.destructiveHint === true) {
      push("MCP017", `tool "${name}" is marked both read-only and destructive`, { tool: name, severity: "error" });
    }
  }

  const resources = evidence.resources;
  if (resources) {
    if (!resources.listOk) {
      push("MCP028", "capabilities.resources is advertised but resources/list failed");
    } else if (resources.count === 0) {
      push("MCP028", "resources/list returned no resources", { severity: "warn" });
    } else if (resources.readOk === false) {
      push("MCP028", `resources/read failed for the first resource: ${resources.readError}`);
    }
    if (resources.cursorLoop) push("MCP023", "resources/list keeps returning the same cursor");
    if (resources.truncated) push("MCP023", "resources/list still returned a cursor after 1000 pages");
  }

  const prompts = evidence.prompts;
  if (prompts?.cursorLoop) push("MCP023", "prompts/list keeps returning the same cursor");
  if (prompts?.truncated) push("MCP023", "prompts/list still returned a cursor after 1000 pages");
  if (prompts) {
    if (!prompts.listOk) {
      push("MCP029", "capabilities.prompts is advertised but prompts/list failed");
    } else if (prompts.count === 0) {
      push("MCP029", "prompts/list returned no prompts", { severity: "warn" });
    } else if (prompts.getOk === false) {
      push("MCP029", `prompts/get failed for the first prompt: ${prompts.getError}`);
    }
  }

  const http = evidence.http;
  if (http) {
    if (http.badEnvelope) {
      push("MCP030", `HTTP response envelope: ${http.badEnvelope}`);
    }
    const contentType = String(http.contentType ?? "");
    if (http.postStatus !== null && !isMcpMediaType(contentType)) {
      push("MCP030", `POST answered ${http.postStatus} with content-type "${contentType}"`);
    }
    // A later response in a different content type breaks the stream just as hard.
    for (const [index, value] of (http.contentTypes ?? []).entries()) {
      if (value && !isMcpMediaType(value)) {
        push("MCP030", `response ${index + 1} has content-type "${value}"`);
        break;
      }
    }
    if (http.redirect) {
      push("MCP030", `POST answered ${http.redirect} redirect: the endpoint is not an MCP transport`);
    }
    if (http.sseInvalid) {
      push("MCP030", "an SSE event was not a JSON-RPC 2.0 message with exactly one result/error");
    }
    if (http.notificationStatus != null) {
      push("MCP032", `a notification was answered with HTTP ${http.notificationStatus}; notifications take 202 with no body`);
    }
    if (http.notificationBody) {
      push("MCP032", "a notification was answered with a body; notifications take no reply");
    }
    if (http.closeWarning) {
      push("MCP031", `session close: ${http.closeWarning}`);
    }
    if (http.sessionIssued && http.sessionRejected) {
      push("MCP031", "server issued a Mcp-Session-Id and then rejected it");
    }
  }
  if (evidence.notifyError) {
    push("MCP032", `notifications/initialized failed: ${evidence.notifyError}`);
  }

  if (evidence.duplicates.length > 0) {
    push("MCP008", `duplicate tool names: ${evidence.duplicates.join(", ")}`);
  }

  if (!evidence.ping?.ok) {
    push("MCP018", `ping failed: ${evidence.ping?.error ?? "no answer"}`);
  }

  const unknown = evidence.unknownMethod?.value;
  const malformedReply = (text) => /malformed JSON-RPC (?:error object|reply)/.test(text ?? "");
  if (evidence.unknownMethod?.ok) {
    if (unknown?.resolved) {
      push("MCP019", "unknown method was answered with a result instead of -32601");
    } else if (unknown?.code !== -32601) {
      push("MCP019", `unknown method answered with code ${unknown?.code}, expected -32601`);
    }
  } else if (!malformedReply(evidence.unknownMethod?.error)) {
    push("MCP019", `unknown method probe failed: ${evidence.unknownMethod?.error}`);
  }

  const malformed = evidence.malformed?.value;
  if (!evidence.malformed?.ok) {
    push("MCP020", `malformed JSON probe failed: ${evidence.malformed?.error}`);
  } else {
    if (!malformed.parseError) push("MCP020", "invalid JSON did not produce a -32700 reply");
    if (!malformed.alive) push("MCP020", "server stopped answering after invalid JSON");
  }

  const missing = evidence.missingTool?.value;
  if (!evidence.missingTool?.ok && !evidence.exit && !malformedReply(evidence.missingTool?.error)) {
    push("MCP021", `unknown tool call failed: ${evidence.missingTool?.error}`, { severity: "error" });
  } else if (!missing?.isError && !missing?.code && !malformedReply(evidence.missingTool?.error)) {
    push("MCP021", "unknown tool call neither returned isError nor a JSON-RPC error");
  }

  if (!evidence.cancellationAlive?.ok && !evidence.exit) {
    push("MCP022", `server did not survive cancellation: ${evidence.cancellationAlive?.error}`);
  }

  if (evidence.paginationTruncated) push("MCP023", "tools/list still returned a cursor after 1000 pages");
  if (evidence.cursorLoop) {
    push("MCP023", "tools/list keeps returning the same cursor");
  }

  const timedOut = new Set();
  for (const timeout of evidence.timeouts) {
    const key = `${timeout.method}|${timeout.ms}`;
    if (timedOut.has(key)) continue;
    timedOut.add(key);
    if (!timeout.oversize) push("MCP024", `${timeout.method} exceeded its deadline (${timeout.ms} ms)`);
  }

  if (evidence.exit) {
    push("MCP025", `server exited during probing: ${JSON.stringify(evidence.exit)}`);
  } else if (evidence.stdinClosed) {
    push("MCP025", `server closed its stdin during probing: ${evidence.stdinClosed}`);
  }

  return dedupe(findings).sort(bySeverity);
}

// One transport defect often surfaces through several probes; report it once.
function dedupe(findings) {
  const seen = new Set();
  return findings.filter((item) => {
    const key = `${item.rule}\u0000${item.message}\u0000${item.tool ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function bySeverity(a, b) {
  return SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.rule.localeCompare(b.rule);
}

export function score(findings) {
  const errors = findings.filter((item) => item.severity === "error").length;
  const warns = findings.filter((item) => item.severity === "warn").length;
  const infos = findings.filter((item) => item.severity === "info").length;
  let grade = "A";
  if (errors > 0) grade = errors > 2 ? "D" : "C";
  else if (warns > 2) grade = "B";
  if (errors > 5) grade = "F";
  return { errors, warns, infos, grade };
}
