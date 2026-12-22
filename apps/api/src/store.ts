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
};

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
