import { createHmac, timingSafeEqual } from "node:crypto";

export const DEFAULT_BASE_URL = "https://api.sendified.com";
// Bounds webhook timestamp skew. Without a replay window, captured signed requests
// can be replayed indefinitely; 300s tolerates clock skew and retries. Override
// via toleranceSeconds (< 0 or Infinity to disable).
export const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300;

export class SendifiedError extends Error {
  constructor({ status, code = "", reason, id, suppressed, retryAfter }) {
    super([`Sendified HTTP ${status}`, code, reason].filter(Boolean).join(": "));
    Object.assign(this, { name: "SendifiedError", status, code, ...(reason !== undefined && { reason }), ...(id !== undefined && { id }), ...(suppressed !== undefined && { suppressed }), ...(retryAfter !== undefined && { retryAfter }) });
  }
  isInvalidToken() { return this.status === 410; }
}

const toBase64 = (b) => typeof Buffer !== "undefined" ? Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("base64") : btoa(Array.from(b, (c) => String.fromCharCode(c)).join(""));
const webhookErr = (msg, code) => Object.assign(new Error(msg), { code });

export class Sendified {
  #apiKey; #baseUrl; #fetch;
  constructor(apiKeyOrOpts, options = {}) {
    const opts = typeof apiKeyOrOpts === "string" ? { ...options, apiKey: apiKeyOrOpts } : (apiKeyOrOpts ?? {});
    if (!opts.apiKey) throw new Error("Sendified apiKey is required");
    this.#apiKey = opts.apiKey;
    this.#baseUrl = (opts.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.#fetch = opts.fetch ?? globalThis.fetch;
  }
  emails = {
    send: ({ idempotencyKey: rk, attachments, ...rest }, opts) => this.#req("POST", "/v1/emails",
      attachments ? { ...rest, attachments: attachments.map((a) => ({ ...a, content: a.content instanceof Uint8Array ? toBase64(a.content) : a.content })) } : rest,
      opts?.idempotencyKey ?? rk),
  };
  push = { send: ({ idempotencyKey: rk, ...body }, opts) => this.#req("POST", "/v1/push", body, opts?.idempotencyKey ?? rk) };
  messages = { get: (id) => this.#req("GET", `/v1/messages/${encodeURIComponent(id)}`) };

  async #req(method, path, body, idempotencyKey) {
    const headers = { Authorization: `Bearer ${this.#apiKey}`, Accept: "application/json", ...(body !== undefined && { "Content-Type": "application/json" }), ...(idempotencyKey && { "Idempotency-Key": idempotencyKey }) };
    const res = await this.#fetch(`${this.#baseUrl}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let data;
    try { if (text) data = JSON.parse(text); } catch {}
    if (!res.ok) {
      const ra = res.headers.get("retry-after")?.trim();
      throw new SendifiedError({ status: res.status, code: data?.error ?? "", reason: data?.reason, id: data?.id, suppressed: data?.suppressed, retryAfter: ra && /^\d+$/.test(ra) ? Number(ra) : data?.retryAfter });
    }
    return data;
  }
}

export function verifyWebhook({ payload, signature, secret, toleranceSeconds = DEFAULT_WEBHOOK_TOLERANCE_SECONDS, now } = {}) {
  if (!secret || typeof signature !== "string" || !signature) throw webhookErr("Invalid Sendified webhook signature", "invalid_signature");
  let tsRaw = "", ts = 0;
  const sigs = [];
  for (const part of signature.split(",")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim(), v = part.slice(eq + 1).trim();
    if (k === "t") {
      if (!/^-?\d+$/.test(v) || (tsRaw && tsRaw !== v)) throw webhookErr("Invalid Sendified webhook signature", "invalid_signature");
      tsRaw = v; ts = Number(v);
    } else if (k === "v1" && /^[0-9a-fA-F]{64}$/.test(v)) sigs.push(Buffer.from(v, "hex"));
  }
  if (!tsRaw || !sigs.length) throw webhookErr("Invalid Sendified webhook signature", "invalid_signature");
  const raw = typeof payload === "string" ? Buffer.from(payload, "utf8") : Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength);
  const expected = createHmac("sha256", secret).update(`${tsRaw}.`).update(raw).digest();
  if (!sigs.some((sig) => timingSafeEqual(sig, expected))) throw webhookErr("Invalid Sendified webhook signature", "invalid_signature");
  if (Number.isFinite(toleranceSeconds) && toleranceSeconds >= 0) {
    const nowSec = now instanceof Date ? Math.floor(now.getTime() / 1000) : (now ?? Math.floor(Date.now() / 1000));
    if (Math.abs(nowSec - ts) > toleranceSeconds) throw webhookErr("Sendified webhook timestamp outside tolerance", "timestamp_expired");
  }
}
