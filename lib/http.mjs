// Streamable HTTP client: the transport half of MCP. One POST per message, a
// response that is either plain JSON or an SSE stream, and a session header
// the server may require back on every request.
const MAX_BODY = 8 * 1024 * 1024;

export class HttpError extends Error {
  constructor(message, { status = null, body = "" } = {}) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

const HEADERS = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
};

function parseSse(text) {
  const events = [];
  // CRLF is legal in SSE and some servers use it exclusively: splitting on
  // "\n\n" alone would glue two events into one unparseable frame.
  for (const block of text.replace(/\r\n/g, "\n").split(/\n\n+/)) {
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data) continue;
    try {
      events.push(JSON.parse(data));
    } catch {
      events.push({ __invalidSse: true });
    }
  }
  return events;
}

export class HttpClient {
  constructor({ url, requestTimeoutMs = 8_000, fetchImpl = globalThis.fetch } = {}) {
    if (!url) throw new Error("HttpClient needs a url");
    this.url = url;
    this.requestTimeoutMs = requestTimeoutMs;
    this.fetch = fetchImpl;
    this.sessionId = null;
    this.nextId = 1;
    this.protocolVersion = null;
    this.garbage = [];
    this.orphans = [];
    this.protocolErrors = [];
    this.oversizeLines = 0;
    this.notifyError = null;
    this.badVersion = 0;
    this.stdinClosed = null;
    this.timeouts = [];
    this.unhandled = [];
    this.stderrTail = [];
    this.exitInfo = null;
    this.evidence = { postStatus: null, contentType: null, sse: false, sessionIssued: false, sessionRejected: false };
  }

  start() {}

  #headers() {
    const headers = { ...HEADERS };
    if (this.sessionId) headers["mcp-session-id"] = this.sessionId;
    if (this.protocolVersion) headers["mcp-protocol-version"] = this.protocolVersion;
    return headers;
  }

  // Node's fetch abort surfaces as a DOMException with a numeric \`code\`
  // (ABORT_ERR = 20). Without this guard the audit classified it as a JSON-RPC
  // error code, so a server that stalled on tools/call looked like a clean pass.
  #timeoutOr(error, payload, timeoutMs, signal) {
    if (error instanceof HttpError) return error;
    if (signal?.aborted || error?.name === "AbortError" || error?.name === "TimeoutError") {
      this.timeouts.push({ method: payload.method ?? "notification", ms: timeoutMs });
      return Object.assign(new Error(`HTTP request timed out after ${timeoutMs} ms`), {
        timeout: true,
        method: payload.method,
      });
    }
    return error;
  }

  async #body(response, payload, timeoutMs, controller) {
    // A server can stream without end; the report must stay bounded. Read the
    // body in chunks and stop at MAX_BODY with a visible error instead of OOM.
    const reader = response.body?.getReader();
    if (!reader) {
      try {
        return await response.text();
      } catch (error) {
        throw this.#timeoutOr(error, payload, timeoutMs, controller.signal);
      }
    }
    const decoder = new TextDecoder();
    let text = "";
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BODY) {
          throw new HttpError(`response body exceeded ${MAX_BODY} bytes for ${payload.method ?? "notification"}`, {
            status: response.status,
            body: "",
          });
        }
        text += decoder.decode(value, { stream: true });
      }
      return text + decoder.decode();
    } catch (error) {
      throw this.#timeoutOr(error, payload, timeoutMs, controller.signal);
    } finally {
      await reader.cancel().catch(() => {});
    }
  }

  async post(payload, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response;
      try {
        response = await this.fetch(this.url, {
          method: "POST",
          headers: this.#headers(),
          body: JSON.stringify(payload),
          signal: controller.signal,
          // A redirect means the endpoint is not an MCP transport: following it
          // would make a plain web server look like a working one.
          redirect: "manual",
        });
      } catch (error) {
        if (controller.signal.aborted) {
          // MCP024 keys on the timeout record, not on the message text.
          this.timeouts.push({ method: payload.method ?? "notification", ms: timeoutMs });
          throw Object.assign(new Error(`HTTP request timed out after ${timeoutMs} ms`), {
            timeout: true,
            method: payload.method,
          });
        }
        throw error;
      }
      const hadSession = Boolean(this.sessionId);
      const contentType = response.headers.get("content-type") ?? "";
      const mediaType = (contentType.split(";")[0] ?? "").trim().toLowerCase();
      this.evidence.contentTypes ??= [];
      this.evidence.contentTypes.push(mediaType);
      if (response.status >= 300 && response.status < 400) {
        this.evidence.redirect = response.status;
        throw new HttpError(`HTTP ${response.status} redirect: the endpoint is not an MCP transport`, {
          status: response.status,
          body: "",
        });
      }
      if (payload.method === "initialize" || this.evidence.postStatus === null) {
        this.evidence.postStatus = response.status;
        this.evidence.contentType = contentType;
      }
      // A session is rejected by 404 (expired/unknown), not by any other
      // error: a probe-specific 400 says nothing about the session.
      if (hadSession && response.status === 404) this.evidence.sessionRejected = true;
      const session = response.headers.get("mcp-session-id");
      if (session) {
        this.sessionId = session;
        this.evidence.sessionIssued = true;
      }
      if (payload.id === undefined) {
        if (!response.ok) {
          const body = await this.#body(response, payload, timeoutMs, controller);
          throw new HttpError(`HTTP ${response.status} for ${payload.method ?? "notification"}`, {
            status: response.status,
            body: body.slice(0, 500),
          });
        }
        // 202 is the spec answer; 200/204 mean the server tried to answer.
        if (response.status !== 202) this.evidence.notificationStatus = response.status;
        // Anything readable is a reply to a message that must not be answered.
        const body = await this.#body(response, payload, timeoutMs, controller);
        if (body.trim()) this.evidence.notificationBody = true;
        return null;
      }
      if (mediaType === "text/event-stream") {
        this.evidence.sse = true;
        if (!response.ok) {
          this.evidence.badEnvelope = `HTTP ${response.status} with text/event-stream`;
          throw new HttpError(`HTTP ${response.status} for ${payload.method ?? "notification"}`, {
            status: response.status,
            body: "",
          });
        }
        try {
          return await this.#readSse(response, payload.id);
        } catch (error) {
          throw this.#timeoutOr(error, payload, timeoutMs, controller.signal);
        }
      }
      const text = await this.#body(response, payload, timeoutMs, controller);
      if (!response.ok) {
        throw new HttpError(`HTTP ${response.status} for ${payload.method ?? "notification"}`, {
          status: response.status,
          body: text.slice(0, 500),
        });
      }
      if (!text.trim()) return null;
      let message;
      try {
        message = JSON.parse(text);
      } catch {
        this.garbage.push(text.slice(0, 200));
        return null;
      }
      // The transport must pair replies with the request that asked for them.
      if (!message || !Object.hasOwn(message, "id") || message.id !== payload.id) {
        this.evidence.badEnvelope = !message || !Object.hasOwn(message, "id")
            ? "response has no id"
            : `response id ${JSON.stringify(message.id)} does not match request ${payload.id}`;
        this.orphans.push({ id: message?.id ?? null, expected: payload.id });
        throw new HttpError(`response id ${JSON.stringify(message?.id)} does not match request ${payload.id}`, {
          status: response.status,
          body: text.slice(0, 500),
        });
      }
      if (message && (message.jsonrpc !== "2.0" || typeof message !== "object")) {
        this.evidence.badEnvelope = "response is not a JSON-RPC 2.0 message";
        throw new HttpError("response is not a JSON-RPC 2.0 message", { status: response.status, body: text.slice(0, 500) });
      }
      if (message && (Object.hasOwn(message, "result") === Object.hasOwn(message, "error"))) {
        this.evidence.badEnvelope = "response carries both or neither of result/error";
        throw new HttpError("response must carry exactly one of result/error", { status: response.status, body: text.slice(0, 500) });
      }
      if (Object.hasOwn(message, "error") && (message.error === null || typeof message.error !== "object" || Array.isArray(message.error))) {
        this.evidence.badEnvelope = "error is not a JSON-RPC error object";
        throw new HttpError("error is not a JSON-RPC error object", { status: response.status, body: text.slice(0, 500) });
      }
      return message;
    } finally {
      clearTimeout(timer);
    }
  }

  // Streams the SSE body until the matching reply arrives: a server that keeps
  // the stream open must not turn every probe into a timeout.
  async #readSse(response, id) {
    if (!response.body) return null;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let size = 0;
    let found = null;
    try {
      while (!found) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BODY) throw new HttpError(`SSE stream exceeded ${MAX_BODY} bytes`);
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.replace(/\r\n/g, "\n").split(/\n\n/);
        buffer = parts.pop() ?? "";
        for (const part of parts) {
          for (const event of parseSse(part)) {
            if (!event || typeof event !== "object") {
              this.evidence.sseInvalid = true;
              this.evidence.badEnvelope = "SSE frame is not a JSON-RPC object";
              continue;
            }
            if (event.__invalidSse) {
              this.evidence.sseInvalid = true;
              this.evidence.badEnvelope = "SSE frame is not JSON";
              continue;
            }
            const isReply = Object.hasOwn(event, "result") || Object.hasOwn(event, "error");
            if (isReply && event.id !== id) {
              const detail = !Object.hasOwn(event, "id")
                ? "response has no id"
                : `response id ${JSON.stringify(event.id)} does not match request ${id}`;
              this.evidence.badEnvelope = detail;
              this.orphans.push({ id: event.id ?? null, expected: id });
              throw new HttpError(detail);
            }
            if (event.id === id) {
              const valid =
                event.jsonrpc === "2.0" &&
                Object.hasOwn(event, "result") !== Object.hasOwn(event, "error") &&
                (!Object.hasOwn(event, "error") || (event.error !== null && typeof event.error === "object"));
              if (!valid) this.evidence.sseInvalid = true;
              found = event;
            }
          }
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    return found;
  }

  /** Posts a body that is not JSON-RPC: the parse-error probe. */
  async writeRaw(text) {
    let response;
    try {
      response = await this.fetch(this.url, {
        method: "POST",
        headers: this.#headers(),
        body: text,
        signal: AbortSignal.timeout(this.requestTimeoutMs),
      });
    } catch (error) {
      throw this.#timeoutOr(error, { method: "malformed-json" }, this.requestTimeoutMs, null);
    }
    let body;
    try {
      body = await this.#body(response, { method: "malformed-json" }, this.requestTimeoutMs, { aborted: false });
    } catch (error) {
      // A body read error is not a deadline: only AbortError/TimeoutError
      // (checked inside #timeoutOr) may be reported as MCP024.
      throw this.#timeoutOr(error, { method: "malformed-json" }, this.requestTimeoutMs, null);
    }
    try {
      const parsed = JSON.parse(body);
      if (parsed?.error?.code === -32700) this.orphans.push({ error: parsed.error });
    } catch {
      // A 400 without a JSON body is still a rejection, just not the spec's.
    }
    return body;
  }

  async request(method, params, { timeoutMs = this.requestTimeoutMs } = {}) {
    const id = `mcplint-http-${this.nextId++}`;
    const message = { jsonrpc: "2.0", id, method };
    if (params !== undefined) message.params = params;
    const reply = await this.post(message, timeoutMs);
    if (!reply) throw new HttpError(`${method} produced no JSON-RPC reply`);
    if (reply.error) {
      const error = new Error(reply.error.message ?? "JSON-RPC error");
      error.code = reply.error.code;
      throw Object.assign(error, { rpc: true });
    }
    if (method === "initialize" && typeof reply.result?.protocolVersion === "string") {
      this.protocolVersion = reply.result.protocolVersion;
    }
    return reply.result;
  }

  async notify(method, params) {
    const message = { jsonrpc: "2.0", method };
    if (params !== undefined) message.params = params;
    await this.post(message, this.requestTimeoutMs);
  }

  async close() {
    if (!this.sessionId) return;
    try {
      const response = await this.fetch(this.url, {
        method: "DELETE",
        headers: this.#headers(),
        signal: AbortSignal.timeout(this.requestTimeoutMs),
      });
      // 405 is explicitly allowed: a server may refuse DELETE while still
      // honouring the session on every other request.
      if (response.status >= 400 && response.status !== 405) this.evidence.sessionRejected = true;
    } catch (error) {
      this.evidence.closeWarning = error?.name === "TimeoutError"
        ? "DELETE timed out"
        : "DELETE failed";
    }
  }
}
