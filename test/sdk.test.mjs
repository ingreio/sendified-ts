import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHmac } from "node:crypto";
import { Sendified, SendifiedError, verifyWebhook } from "../src/index.mjs";

function sign(ts, payload, secret) {
  return createHmac("sha256", secret).update(`${ts}.`).update(payload).digest("hex");
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null); }
      catch (err) { reject(err); }
    });
    req.on("error", reject);
  });
}

describe("Sendified TS SDK", () => {
  let server;
  let baseUrl;
  let lastRequest;

  before(async () => {
    server = http.createServer(async (req, res) => {
      const body = await readJson(req);
      lastRequest = { method: req.method, url: req.url, headers: req.headers, body };
      res.setHeader("Content-Type", "application/json");

      if (req.method === "POST" && req.url === "/v1/emails") {
        if (body.to === "suppressed@example.com") {
          res.writeHead(422);
          return res.end(JSON.stringify({ id: "eml_sup", error: "recipient_suppressed", suppressed: ["suppressed@example.com"] }));
        }
        res.writeHead(200);
        return res.end(JSON.stringify({ id: "eml_1", status: "sent", providerId: "ses_1" }));
      }
      if (req.method === "POST" && req.url === "/v1/push") {
        if (body.token === "tok-ok") {
          res.writeHead(200);
          return res.end(JSON.stringify({ id: "psh_1", status: "delivered", providerId: "apns_1" }));
        }
        if (body.token === "tok-gone") {
          res.writeHead(410);
          return res.end(JSON.stringify({ id: "psh_gone", error: "invalid_token", reason: "BadDeviceToken" }));
        }
        if (body.token === "tok-rl") {
          res.writeHead(429, { "Retry-After": "30" });
          return res.end(JSON.stringify({ error: "rate_limited", reason: "quota exceeded" }));
        }
      }
      if (req.method === "GET" && req.url === "/v1/messages/eml_1") {
        res.writeHead(200);
        return res.end(JSON.stringify({
          message: { id: "eml_1", orgId: "org_1", environment: "live", channel: "email", sender: "a@b.com", recipientRef: "u@b.com", status: "sent", createdAt: 10, updatedAt: 11 },
          events: [{ id: "evt_1", messageId: "eml_1", orgId: "org_1", eventType: "accepted", createdAt: 11 }],
        }));
      }
      res.writeHead(404);
      res.end(JSON.stringify({ error: "not_found" }));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(() => new Promise((resolve) => server.close(resolve)));

  it("sends email with Uint8Array attachment base64 encoding and Idempotency-Key", async () => {
    const sf = new Sendified("sf_live_abc", { baseUrl });
    const bytes = new Uint8Array([0, 1, 2, 255]);
    const res = await sf.emails.send({
      from: "sender@example.com",
      to: "user@example.com",
      subject: "Hello",
      text: "Body",
      attachments: [{ filename: "bin.dat", content: bytes, contentType: "application/octet-stream" }],
    }, { idempotencyKey: "idem-1" });

    assert.deepEqual(res, { id: "eml_1", status: "sent", providerId: "ses_1" });
    assert.equal(lastRequest.headers.authorization, "Bearer sf_live_abc");
    assert.equal(lastRequest.headers["idempotency-key"], "idem-1");
    assert.equal(lastRequest.body.attachments[0].content, Buffer.from(bytes).toString("base64"));
    assert.equal(lastRequest.body.idempotencyKey, undefined);
  });

  it("handles push 200, 410 invalid_token, 429 Retry-After, and 422 suppressed", async () => {
    const sf = new Sendified({ apiKey: "sf_test_xyz", baseUrl: `${baseUrl}/` });
    const ok = await sf.push.send({ app: "emlir", platform: "apns", token: "tok-ok", alert: { title: "Hi", body: "There" }, idempotencyKey: "idem-p1" });
    assert.deepEqual(ok, { id: "psh_1", status: "delivered", providerId: "apns_1" });
    assert.equal(lastRequest.headers["idempotency-key"], "idem-p1");
    assert.equal("idempotencyKey" in lastRequest.body, false);

    await assert.rejects(
      () => sf.push.send({ platform: "apns", token: "tok-gone" }),
      (err) => err instanceof SendifiedError && err.status === 410 && err.code === "invalid_token" && err.reason === "BadDeviceToken" && err.id === "psh_gone" && err.isInvalidToken() === true,
    );

    await assert.rejects(
      () => sf.push.send({ platform: "fcm", token: "tok-rl" }),
      (err) => err instanceof SendifiedError && err.status === 429 && err.code === "rate_limited" && err.retryAfter === 30 && err.isInvalidToken() === false,
    );

    await assert.rejects(
      () => sf.emails.send({ from: "a@b.com", to: "suppressed@example.com", subject: "s", text: "t" }),
      (err) => err instanceof SendifiedError && err.status === 422 && err.code === "recipient_suppressed" && err.suppressed?.length === 1 && err.suppressed[0] === "suppressed@example.com",
    );
  });

  it("fetches message details via messages.get", async () => {
    const sf = new Sendified("sf_live_abc", { baseUrl });
    const detail = await sf.messages.get("eml_1");
    assert.equal(detail.message.id, "eml_1");
    assert.equal(detail.events.length, 1);
    assert.equal(detail.events[0].eventType, "accepted");
  });

  it("verifies webhook signatures (valid, rotated multi-v1, tampered body, expired timestamp)", () => {
    const payload = JSON.stringify({ id: "evt_1", type: "email.delivered" });
    const secret = "whsec_live_123";
    const ts = 1700000200;
    const now = 1700000300;
    const goodSig = `t=${ts},v1=${sign(ts, payload, secret)}`;

    assert.doesNotThrow(() => verifyWebhook({ payload, signature: goodSig, secret, now }));
    assert.doesNotThrow(() => verifyWebhook({ payload: new TextEncoder().encode(payload), signature: goodSig, secret, now }));

    const rotatedSig = `t=${ts},v1=${sign(ts, payload, "whsec_old")},v1=${sign(ts, payload, secret)}`;
    assert.doesNotThrow(() => verifyWebhook({ payload, signature: rotatedSig, secret, now }));

    assert.throws(
      () => verifyWebhook({ payload: '{"id":"evt_1","type":"tampered"}', signature: goodSig, secret, now }),
      (err) => err.code === "invalid_signature",
    );

    assert.throws(
      () => verifyWebhook({ payload, signature: goodSig, secret, now: ts + 301 }),
      (err) => err.code === "timestamp_expired",
    );

    // Negative tolerance disables replay window
    assert.doesNotThrow(() => verifyWebhook({ payload, signature: goodSig, secret, now: ts + 9999, toleranceSeconds: -1 }));
  });
});
