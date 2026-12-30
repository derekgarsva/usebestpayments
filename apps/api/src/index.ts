import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Evidence, PaymentIntent, Tier } from "./engine/domain.js";
import { matchEvidence } from "./engine/matching.js";
import { signPayload, verifySignature } from "./hmac.js";
import {
  EventStore,
  IntentStore,
  OutboxStore,
  type DevEvent,
  type OutboxEvent,
  type OutboxType,
  type StoredIntent,
} from "./store.js";

const PORT = Number(process.env.PORT ?? 8787);
const SECRET = process.env.DEV_HMAC_SECRET ?? "ubp-dev-secret";
const WEBHOOK_URL = process.env.UBW_WEBHOOK_URL ?? "";
const WEBHOOK_SECRET = process.env.UBW_WEBHOOK_SECRET ?? "ubp-webhook-dev-secret";
const MAX_SKEW_MS = 5 * 60 * 1000;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_FIELD = 10_000;

const store = new EventStore();
await store.init();
const intents = new IntentStore();
await intents.init();
const outbox = new OutboxStore();
await outbox.init();
const HOUR_MS = 60 * 60 * 1000;

/** Persiste un evento de salida y trata de entregarlo de inmediato (firmado). */
async function emit(intent: StoredIntent, type: OutboxType, extra: Record<string, unknown>): Promise<OutboxEvent> {
  const event: OutboxEvent = {
    id: randomUUID(),
    storeId: intent.storeId,
    intentId: intent.id,
    type,
    payload: {
      eventId: randomUUID(),
      type,
      timestamp: new Date().toISOString(),
      intentId: intent.id,
      storeId: intent.storeId,
      externalRef: intent.externalRef ?? null,
      shortCode: intent.shortCode,
      amountMinor: intent.amountMinor,
      currency: intent.currency,
      status: intent.status,
      ...extra,
    },
    status: "pending",
    attempts: 0,
    createdAt: new Date().toISOString(),
  };
  await outbox.save(event);
  return deliver(event);
}

async function deliver(event: OutboxEvent): Promise<OutboxEvent> {
  if (!WEBHOOK_URL) return event;
  const body = JSON.stringify(event.payload);
  const timestamp = Date.now().toString();
  const attempt: OutboxEvent = { ...event, attempts: event.attempts + 1 };
  try {
    const res = await fetch(WEBHOOK_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-ubp-event-id": event.id,
        "x-ubp-timestamp": timestamp,
        "x-ubp-signature": signPayload(WEBHOOK_SECRET, timestamp, body),
      },
      body,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const delivered: OutboxEvent = { ...attempt, status: "delivered", deliveredAt: new Date().toISOString(), lastError: undefined };
    await outbox.save(delivered);
    console.log(`[webhook] ${event.type} delivered (${event.intentId})`);
    return delivered;
  } catch (err) {
    const failed: OutboxEvent = { ...attempt, status: "failed", lastError: err instanceof Error ? err.message : String(err) };
    await outbox.save(failed);
    console.log(`[webhook] ${event.type} failed (${event.intentId}): ${failed.lastError}`);
    return failed;
  }
}

function makeShortCode(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let code = "";
  for (const byte of randomBytes(5)) code += alphabet.charAt(byte % alphabet.length);
  return `UBP-${code}`;
}

function rank(tier: Tier): number {
  return tier === "T1" ? 0 : tier === "T2" ? 1 : 2;
}

function toDomainIntent(intent: StoredIntent): PaymentIntent {
  return {
    id: intent.id,
    storeId: intent.storeId,
    accountId: "",
    shortCode: intent.shortCode,
    amountMinor: intent.amountMinor,
    currency: intent.currency,
    bankCode: intent.bankCode,
    accountNumber: intent.accountNumber,
    expiresAt: intent.expiresAt,
    status: intent.status,
  };
}

function toDomainEvidence(event: DevEvent): Evidence {
  return {
    id: event.eventId,
    storeId: event.storeId ?? "",
    source: "android",
    bankCode: event.bankCode,
    direction: event.direction ?? "unknown",
    amountMinor: event.amountMinor,
    currency: event.currency,
    reference: event.reference,
    concept: event.concept,
    destinationAccount: event.destinationAccount,
    capturedAt: event.postedAt,
  };
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type, x-device-id, x-timestamp, x-signature",
    "access-control-allow-methods": "GET, POST, OPTIONS",
  });
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > MAX_BODY_BYTES) throw new Error("body too large");
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function validField(value: unknown): value is string | undefined {
  return value === undefined || (typeof value === "string" && value.length <= MAX_FIELD);
}

function parseEvent(body: string): DevEvent | null {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;
  if (typeof data.eventId !== "string" || !data.eventId) return null;
  if (typeof data.deviceId !== "string" || !data.deviceId) return null;
  if (typeof data.packageName !== "string" || !data.packageName) return null;
  if (typeof data.postedAt !== "number" || !Number.isFinite(data.postedAt)) return null;
  if (!validField(data.title) || !validField(data.text) || !validField(data.bigText) || !validField(data.subText)) {
    return null;
  }
  const direction = data.direction;
  if (direction !== undefined && direction !== "in" && direction !== "out" && direction !== "unknown") return null;
  if (data.amountMinor !== undefined && (typeof data.amountMinor !== "number" || !Number.isFinite(data.amountMinor))) return null;
  if (!validField(data.storeId) || !validField(data.bankCode) || !validField(data.currency)
      || !validField(data.reference) || !validField(data.concept) || !validField(data.destinationAccount)
      || !validField(data.parserVersion)) {
    return null;
  }
  return {
    eventId: data.eventId,
    deviceId: data.deviceId,
    packageName: data.packageName,
    postedAt: data.postedAt,
    receivedAt: new Date().toISOString(),
    title: data.title as string | undefined,
    text: data.text as string | undefined,
    bigText: data.bigText as string | undefined,
    subText: data.subText as string | undefined,
    storeId: data.storeId as string | undefined,
    bankCode: data.bankCode as string | undefined,
    direction: direction as "in" | "out" | "unknown" | undefined,
    amountMinor: data.amountMinor as number | undefined,
    currency: data.currency as string | undefined,
    reference: data.reference as string | undefined,
    concept: data.concept as string | undefined,
    destinationAccount: data.destinationAccount as string | undefined,
    parserVersion: data.parserVersion as string | undefined,
  };
}

const server = createServer((req, res) => {
  void (async () => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "content-type, x-device-id, x-timestamp, x-signature",
        "access-control-allow-methods": "GET, POST, OPTIONS",
      });
      res.end();
      return;
    }
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

    if (req.method === "GET" && url.pathname === "/health") {
      sendJson(res, 200, { ok: true, service: "ubp-api", time: new Date().toISOString() });
      return;
    }

    if (req.method === "GET" && url.pathname === "/v1/dev-events") {
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 50), 1), 500);
      sendJson(res, 200, { events: await store.last(limit) });
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/dev-events") {
      const timestamp = req.headers["x-timestamp"];
      const signature = req.headers["x-signature"];
      const deviceId = req.headers["x-device-id"];
      if (typeof timestamp !== "string" || typeof signature !== "string" || typeof deviceId !== "string") {
        sendJson(res, 401, { error: "missing device credentials" });
        return;
      }
      const ts = Number(timestamp);
      if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > MAX_SKEW_MS) {
        sendJson(res, 401, { error: "stale timestamp" });
        return;
      }

      let body: string;
      try {
        body = await readBody(req);
      } catch {
        sendJson(res, 413, { error: "body too large" });
        return;
      }

      if (!verifySignature(SECRET, timestamp, body, signature)) {
        sendJson(res, 401, { error: "invalid signature" });
        return;
      }

      const event = parseEvent(body);
      if (!event) {
        sendJson(res, 400, { error: "invalid event" });
        return;
      }
      if (event.deviceId !== deviceId) {
        sendJson(res, 400, { error: "device id mismatch" });
        return;
      }
      if (store.has(event.eventId)) {
        sendJson(res, 200, { ok: true, duplicate: true });
        return;
      }

      await store.append(event);
      console.log(`[event] ${event.packageName} ${event.eventId}`);

      let match: { intentId: string; tier: Tier; score: number; reasons: string[] } | null = null;
      if (event.storeId) {
        const candidatas = intents
          .list(event.storeId)
          .filter((intent) => intent.status === "pending" && intent.expiresAt + 24 * HOUR_MS > Date.now());
        let best: { intent: StoredIntent; result: ReturnType<typeof matchEvidence> } | null = null;
        for (const intent of candidatas) {
          const result = matchEvidence(toDomainIntent(intent), toDomainEvidence(event), Date.now(), false);
          if (
            !best ||
            rank(result.tier) < rank(best.result.tier) ||
            (rank(result.tier) === rank(best.result.tier) && result.score > best.result.score)
          ) {
            best = { intent, result };
          }
        }
        if (best && best.result.tier !== "T3") {
          const tier = best.result.tier;
          const updated = await intents.save({
            ...best.intent,
            status: tier === "T1" ? "confirmed" : "review",
          });
          await emit(updated, tier === "T1" ? "payment.confirmed" : "payment.review_required", {
            tier,
            score: best.result.score,
            reasons: best.result.reasons,
            evidenceId: event.eventId,
            bankCode: event.bankCode ?? null,
            reference: event.reference ?? null,
            parserVersion: event.parserVersion ?? null,
            actor: "engine",
          });
          match = {
            intentId: best.intent.id,
            tier,
            score: best.result.score,
            reasons: best.result.reasons,
          };
        }
      }

      sendJson(res, 200, { ok: true, duplicate: false, match });
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/intents") {
      let body: string;
      try {
        body = await readBody(req);
      } catch {
        sendJson(res, 413, { error: "body too large" });
        return;
      }
      let raw: unknown;
      try {
        raw = JSON.parse(body);
      } catch {
        sendJson(res, 400, { error: "invalid json" });
        return;
      }
      const data = (raw ?? {}) as Record<string, unknown>;
      if (typeof data.storeId !== "string" || !data.storeId) {
        sendJson(res, 400, { error: "storeId required" });
        return;
      }
      if (typeof data.amountMinor !== "number" || !Number.isInteger(data.amountMinor) || data.amountMinor <= 0) {
        sendJson(res, 400, { error: "amountMinor must be a positive integer" });
        return;
      }
      const ttlSeconds =
        typeof data.ttlSeconds === "number" && data.ttlSeconds > 0 && data.ttlSeconds <= 7 * 86400
          ? Math.floor(data.ttlSeconds)
          : 30 * 60;
      const now = Date.now();
      const intent = await intents.save({
        id: randomUUID(),
        storeId: data.storeId,
        externalRef: typeof data.externalRef === "string" && data.externalRef ? data.externalRef : undefined,
        shortCode: typeof data.shortCode === "string" && data.shortCode ? data.shortCode : makeShortCode(),
        amountMinor: data.amountMinor,
        currency: typeof data.currency === "string" && data.currency ? data.currency : "VES",
        bankCode: typeof data.bankCode === "string" ? data.bankCode : undefined,
        accountNumber: typeof data.accountNumber === "string" ? data.accountNumber : undefined,
        status: "pending",
        expiresAt: now + ttlSeconds * 1000,
        createdAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
      });
      sendJson(res, 200, intent);
      return;
    }

    if (req.method === "GET" && url.pathname === "/v1/intents") {
      const storeId = url.searchParams.get("storeId") ?? undefined;
      sendJson(res, 200, { intents: intents.list(storeId) });
      return;
    }

    const decideMatch = url.pathname.match(/^\/v1\/intents\/([^/]+)\/decide$/);
    if (req.method === "POST" && decideMatch) {
      const intentId = decodeURIComponent(decideMatch[1] ?? "");
      const current = intents.get(intentId);
      if (!current) {
        sendJson(res, 404, { error: "intent not found" });
        return;
      }
      if (current.status === "confirmed" || current.status === "rejected" || current.status === "expired") {
        sendJson(res, 409, { error: `intent already ${current.status}` });
        return;
      }
      let body: string;
      try {
        body = await readBody(req);
      } catch {
        sendJson(res, 413, { error: "body too large" });
        return;
      }
      let raw: unknown;
      try {
        raw = JSON.parse(body);
      } catch {
        sendJson(res, 400, { error: "invalid json" });
        return;
      }
      const data = (raw ?? {}) as Record<string, unknown>;
      const outcome = data.outcome;
      if (outcome !== "confirm" && outcome !== "reject") {
        sendJson(res, 400, { error: "outcome must be confirm or reject" });
        return;
      }
      const actor = typeof data.actor === "string" && data.actor ? data.actor : "merchant";
      const reason = typeof data.reason === "string" && data.reason ? data.reason : undefined;
      const updated = await intents.save({
        ...current,
        status: outcome === "confirm" ? "confirmed" : "rejected",
      });
      const webhook = await emit(updated, outcome === "confirm" ? "payment.confirmed" : "payment.rejected", {
        actor,
        reason: reason ?? null,
        manual: true,
      });
      sendJson(res, 200, { intent: updated, webhook });
      return;
    }

    if (req.method === "GET" && (url.pathname === "/v1/outbox" || url.pathname === "/v1/webhooks")) {
      const storeId = url.searchParams.get("storeId") ?? undefined;
      sendJson(res, 200, { events: outbox.list(storeId) });
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/outbox/retry") {
      let delivered = 0;
      let failed = 0;
      for (const event of outbox.pending()) {
        const result = await deliver(event);
        if (result.status === "delivered") delivered++; else failed++;
      }
      sendJson(res, 200, { delivered, failed });
      return;
    }

    sendJson(res, 404, { error: "not found" });
  })().catch((error: unknown) => {
    console.error(error);
    if (!res.headersSent) sendJson(res, 500, { error: "internal error" });
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`ubp-api listening on http://0.0.0.0:${PORT}`);
});
