/**
 * @param {Record<string, unknown>} o
 * @param {Record<string, unknown>} snap
 */
function attachOpenAIStyleFields(o, snap) {
  if (typeof o.requestID === "string") snap.requestID = o.requestID;
  if (typeof o.param === "string") snap.param = o.param;
  if (typeof o.type === "string") snap.apiErrorType = o.type;
  const headers = o.headers;
  if (headers && typeof /** @type {{ get?: (k: string) => string | null }} */ (headers).get === "function") {
    const h = /** @type {{ get: (k: string) => string | null }} */ (headers);
    const rid = h.get("x-request-id") ?? h.get("x-goog-request-id") ?? h.get("request-id");
    if (rid) snap.headerRequestId = rid;
  }
}

/**
 * @param {unknown} err
 * @param {Set<unknown>} [seen]
 * @returns {Record<string, unknown> | null}
 */
function snapshotErrorLevel(err, seen = new Set()) {
  if (err === null || err === undefined) return null;
  if (typeof err === "string") return { entryKind: "string", message: err.slice(0, 2000) };
  if (typeof err === "number" || typeof err === "boolean") return { entryKind: typeof err, value: err };

  if (typeof AggregateError !== "undefined" && err instanceof AggregateError) {
    if (seen.has(err)) return { entryKind: "aggregate_error", message: "[circular]" };
    seen.add(err);
    const nested = err.errors.slice(0, 6).map((e) => snapshotErrorLevel(e, seen));
    return {
      entryKind: "aggregate_error",
      name: err.name,
      message: err.message,
      errors: nested.filter(Boolean),
    };
  }

  if (err instanceof Error) {
    if (seen.has(err)) return { entryKind: "error", message: "[circular]", name: err.name };
    seen.add(err);
    const o = /** @type {Record<string, unknown>} */ (err);
    /** @type {Record<string, unknown>} */
    const snap = {
      entryKind: "error",
      name: err.name,
      message: err.message,
    };
    if (typeof o.status === "number") snap.status = o.status;
    if (typeof o.statusCode === "number") snap.statusCode = o.statusCode;
    if (typeof o.code === "string" || typeof o.code === "number") snap.code = o.code;
    if (typeof o.lc_error_code === "string") snap.lc_error_code = o.lc_error_code;
    attachOpenAIStyleFields(o, snap);
    const response = o.response;
    if (response && typeof response === "object") {
      const r = /** @type {Record<string, unknown>} */ (response);
      if (typeof r.status === "number") snap.responseStatus = r.status;
      const data = r.data;
      if (data !== undefined) {
        const text = typeof data === "string" ? data : JSON.stringify(data);
        snap.responseBodyPreview = text.slice(0, 2000);
      }
    }
    if (typeof o.error === "object" && o.error !== null) {
      try {
        snap.error = JSON.parse(JSON.stringify(o.error));
      } catch {
        snap.error = String(o.error).slice(0, 500);
      }
    }
    if (typeof err.stack === "string") {
      snap.stack = err.stack.split("\n").slice(0, 8).join("\n");
      if (/openai\//i.test(err.stack)) snap.fromOpenAISDK = true;
    }
    return snap;
  }

  if (typeof err === "object") {
    if (seen.has(err)) return { entryKind: "object", message: "[circular]" };
    seen.add(err);
    const o = /** @type {Record<string, unknown>} */ (err);
    /** @type {Record<string, unknown>} */
    const snap = { entryKind: "object" };
    if (typeof o.message === "string") snap.message = o.message.slice(0, 2000);
    if (typeof o.name === "string") snap.name = o.name;
    if (typeof o.status === "number") snap.status = o.status;
    if (typeof o.statusCode === "number") snap.statusCode = o.statusCode;
    if (typeof o.code === "string") snap.code = o.code;
    if (typeof o.lc_error_code === "string") snap.lc_error_code = o.lc_error_code;
    attachOpenAIStyleFields(o, snap);
    const response = o.response;
    if (response && typeof response === "object") {
      const r = /** @type {Record<string, unknown>} */ (response);
      if (typeof r.status === "number") snap.responseStatus = r.status;
      const data = r.data;
      if (data !== undefined) {
        const text = typeof data === "string" ? data : JSON.stringify(data);
        snap.responseBodyPreview = text.slice(0, 2000);
      }
    }
    snap.keys = Object.keys(o).slice(0, 40);
    return snap;
  }

  return { entryKind: typeof err, value: String(err).slice(0, 500) };
}

/**
 * @param {Record<string, unknown>[]} chain
 * @returns {Record<string, unknown>[]}
 */
function dedupeAdjacentCauseChain(chain) {
  /** @type {Record<string, unknown>[]} */
  const out = [];
  for (const item of chain) {
    const prev = out[out.length - 1];
    if (
      prev &&
      prev.message === item.message &&
      prev.status === item.status &&
      prev.code === item.code
    ) {
      continue;
    }
    out.push(item);
  }
  return out;
}

/**
 * @param {unknown} err
 * @param {number} maxDepth
 * @returns {Record<string, unknown>[]}
 */
function flattenCauseChainRaw(err, maxDepth) {
  /** @type {Record<string, unknown>[]} */
  const chain = [];
  const seen = new Set();
  let cur = err;
  for (let depth = 0; cur != null && depth < maxDepth; depth++) {
    const snap = snapshotErrorLevel(cur, seen);
    if (snap) chain.push(snap);

    const next =
      cur instanceof Error
        ? cur.cause
        : typeof cur === "object" && cur !== null && "cause" in cur
          ? /** @type {{ cause?: unknown }} */ (cur).cause
          : undefined;
    if (next === cur) break;
    cur = next;
  }

  return chain;
}

/**
 * Walk `cause` into a JSON-safe array (adjacent LangChain duplicate wrappers collapsed).
 * @param {unknown} err
 * @param {number} [maxDepth]
 * @returns {Record<string, unknown>[]}
 */
export function flattenCauseChain(err, maxDepth = 8) {
  return dedupeAdjacentCauseChain(flattenCauseChainRaw(err, maxDepth));
}

/**
 * Last chain entry with HTTP status (typically OpenAI SDK APIError).
 * @param {Record<string, unknown>[]} chain
 * @returns {Record<string, unknown> | null}
 */
export function pickRootHttpFromChain(chain) {
  for (let i = chain.length - 1; i >= 0; i--) {
    const e = chain[i];
    if (e && typeof e === "object" && typeof e.status === "number") {
      /** @type {Record<string, unknown>} */
      const out = {
        status: e.status,
        message: typeof e.message === "string" ? e.message : undefined,
        requestID: typeof e.requestID === "string" ? e.requestID : undefined,
        headerRequestId: typeof e.headerRequestId === "string" ? e.headerRequestId : undefined,
        code: e.code,
        param: typeof e.param === "string" ? e.param : undefined,
        apiErrorType: typeof e.apiErrorType === "string" ? e.apiErrorType : undefined,
        fromOpenAISDK: e.fromOpenAISDK === true,
        responseBodyPreview:
          typeof e.responseBodyPreview === "string" ? e.responseBodyPreview.slice(0, 500) : undefined,
      };
      if (e.error !== undefined) {
        try {
          out.apiErrorBody = JSON.parse(JSON.stringify(e.error));
        } catch {
          out.apiErrorBody = String(e.error).slice(0, 300);
        }
      }
      return out;
    }
  }
  return null;
}

/**
 * @param {unknown} err
 * @returns {Record<string, unknown> | null}
 */
export function extractRootHttp(err) {
  return pickRootHttpFromChain(flattenCauseChain(err, 8));
}

/**
 * @param {unknown} err
 * @returns {string}
 */
export function formatCauseMessage(err) {
  const uniq = new Set();
  const parts = [];
  for (const c of flattenCauseChain(err, 8)) {
    const m = typeof c.message === "string" ? c.message : JSON.stringify(c).slice(0, 500);
    if (m && !uniq.has(m)) {
      uniq.add(m);
      parts.push(m);
    }
  }
  return parts.join(" | ");
}
