import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { verifySignature } from "./hmac.js";
import { EventStore, type DevEvent } from "./store.js";

const PORT = Number(process.env.PORT ?? 8787);
const SECRET = process.env.DEV_HMAC_SECRET ?? "ubp-dev-secret";
const MAX_SKEW_MS = 5 * 60 * 1000;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_FIELD = 10_000;

const store = new EventStore();
await store.init();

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
      sendJson(res, 200, { ok: true, duplicate: false });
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
