import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";

export type DevEvent = {
  eventId: string;
  deviceId: string;
  packageName: string;
  postedAt: number;
  receivedAt: string;
  title?: string;
  text?: string;
  bigText?: string;
  subText?: string;
  // Campos parseados por el bot (opcionales hasta que existan los parsers).
  storeId?: string;
  bankCode?: string;
  direction?: "in" | "out" | "unknown";
  amountMinor?: number;
  currency?: string;
  reference?: string;
  concept?: string;
  destinationAccount?: string;
  parserVersion?: string;
};

export type IntentStatus = "pending" | "matched" | "confirmed" | "review" | "rejected" | "expired";

export type StoredIntent = {
  id: string;
  storeId: string;
  externalRef?: string;
  shortCode: string;
  amountMinor: number;
  currency: string;
  bankCode?: string;
  accountNumber?: string;
  status: IntentStatus;
  expiresAt: number;
  createdAt: string;
  updatedAt: string;
};

export type OutboxType = "payment.confirmed" | "payment.review_required" | "payment.rejected";
export type OutboxStatus = "pending" | "delivered" | "failed";

export type OutboxEvent = {
  id: string;
  storeId: string;
  intentId: string;
  type: OutboxType;
  payload: Record<string, unknown>;
  status: OutboxStatus;
  attempts: number;
  lastError?: string;
  createdAt: string;
  deliveredAt?: string;
};

/** Transactional-outbox style store: append-only snapshots, last row per id wins. */
export class OutboxStore {
  private readonly file: string;
  private readonly latest = new Map<string, OutboxEvent>();

  constructor(dir = process.env.UBP_DATA_DIR ?? "data") {
    this.file = path.join(dir, "outbox.jsonl");
  }

  async init(): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    try {
      const raw = await readFile(this.file, "utf8");
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue;
        try {
          const event = JSON.parse(line) as OutboxEvent;
          if (event.id) this.latest.set(event.id, event);
        } catch {
          // Ignore malformed lines from a previous run.
        }
      }
    } catch {
      // First run.
    }
  }

  list(storeId?: string): OutboxEvent[] {
    const all = [...this.latest.values()];
    return storeId ? all.filter((e) => e.storeId === storeId) : all;
  }

  pending(): OutboxEvent[] {
    return [...this.latest.values()].filter((e) => e.status !== "delivered");
  }

  async save(event: OutboxEvent): Promise<OutboxEvent> {
    this.latest.set(event.id, event);
    await appendFile(this.file, `${JSON.stringify(event)}\n`, "utf8");
    return event;
  }
}

/** Append-only intent snapshots; the last row for an id wins. */
export class IntentStore {
  private readonly file: string;
  private readonly latest = new Map<string, StoredIntent>();

  constructor(dir = process.env.UBP_DATA_DIR ?? "data") {
    this.file = path.join(dir, "intents.jsonl");
  }

  async init(): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    try {
      const raw = await readFile(this.file, "utf8");
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue;
        try {
          const intent = JSON.parse(line) as StoredIntent;
          if (intent.id) this.latest.set(intent.id, intent);
        } catch {
          // Ignore malformed lines from a previous run.
        }
      }
    } catch {
      // First run.
    }
  }

  get(id: string): StoredIntent | undefined {
    return this.latest.get(id);
  }

  list(storeId?: string): StoredIntent[] {
    const all = [...this.latest.values()];
    return storeId ? all.filter((intent) => intent.storeId === storeId) : all;
  }

  async save(intent: StoredIntent): Promise<StoredIntent> {
    const updated: StoredIntent = { ...intent, updatedAt: new Date().toISOString() };
    this.latest.set(updated.id, updated);
    await appendFile(this.file, `${JSON.stringify(updated)}\n`, "utf8");
    return updated;
  }
}

/**
 * Append-only JSONL store for the capture spike.
 * It keeps event ids in memory to enforce idempotency on ingest.
 */
export class EventStore {
  private readonly dir: string;
  private readonly file: string;
  private readonly seen = new Set<string>();

  constructor(dir = process.env.UBP_DATA_DIR ?? "data") {
    this.dir = dir;
    this.file = path.join(dir, "dev-events.jsonl");
  }

  async init(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    try {
      const raw = await readFile(this.file, "utf8");
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue;
        try {
          const event = JSON.parse(line) as DevEvent;
          if (event.eventId) this.seen.add(event.eventId);
        } catch {
          // Ignore malformed lines from a previous run.
        }
      }
    } catch {
      // First run: nothing to load.
    }
  }

  has(eventId: string): boolean {
    return this.seen.has(eventId);
  }

  async append(event: DevEvent): Promise<void> {
    this.seen.add(event.eventId);
    await appendFile(this.file, `${JSON.stringify(event)}\n`, "utf8");
  }

  async last(limit: number): Promise<DevEvent[]> {
    try {
      const raw = await readFile(this.file, "utf8");
      const events: DevEvent[] = [];
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue;
        try {
          events.push(JSON.parse(line) as DevEvent);
        } catch {
          // Skip malformed lines.
        }
      }
      return events.slice(-limit);
    } catch {
      return [];
    }
  }
}
