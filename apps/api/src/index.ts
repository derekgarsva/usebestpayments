import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Evidence, PaymentIntent, Tier } from "./engine/domain.js";
import { matchEvidence } from "./engine/matching.js";
import { verifySignature } from "./hmac.js";
import { EventStore, IntentStore, type DevEvent, type StoredIntent } from "./store.js";

const PORT = Number(process.env.PORT ?? 8787);
const SECRET = process.env.DEV_HMAC_SECRET ?? "ubp-dev-secret";
const MAX_SKEW_MS = 5 * 60 * 1000;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_FIELD = 10_000;

const store = new EventStore();
await store.init();
const intents = new IntentStore();
await intents.init();
const HOUR_MS = 60 * 60 * 1000;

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
      || !validField(data.reference) || !validField(data.concept) || !validField(data.destinationAccount)) {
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
  };
}

const server = createServer((req, res) => {
  void (async () => {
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
          if (best.result.tier === "T1") {
            await intents.save({ ...best.intent, status: "matched" });
          }
          match = {
            intentId: best.intent.id,
            tier: best.result.tier,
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

    sendJson(res, 404, { error: "not found" });
  })().catch((error: unknown) => {
    console.error(error);
    if (!res.headersSent) sendJson(res, 500, { error: "internal error" });
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`ubp-api listening on http://0.0.0.0:${PORT}`);
});
