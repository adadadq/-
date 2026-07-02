import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import type { OperationLogEntry } from "@tennis-score/shared";
import { getDataDir } from "./dataPaths.js";
import { getCloudflareKvNamespace } from "./cloudflareStore.js";

const dataDir = getDataDir();
const logFile = path.join(dataDir, "operation-logs.json");
const logKey = "operation-logs.json";
const maxLogs = 1000;

let logQueue = Promise.resolve();

export interface OperationLogInput {
  action: string;
  actor: OperationLogEntry["actor"];
  eventId?: string | null;
  eventName?: string | null;
  summary: string;
  details?: OperationLogEntry["details"];
}

export async function listOperationLogs(options: {
  eventId?: string;
  limit?: number;
} = {}): Promise<OperationLogEntry[]> {
  await logQueue;
  const logs = await readLogsFromDisk();
  const filtered = options.eventId
    ? logs.filter((log) => log.eventId === options.eventId)
    : logs;
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);

  return filtered
    .slice()
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .slice(0, limit);
}

export async function recordOperationLog(input: OperationLogInput): Promise<OperationLogEntry> {
  const operation = logQueue.then(async () => {
    const logs = await readLogsFromDisk();
    const entry: OperationLogEntry = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      action: input.action,
      actor: input.actor,
      eventId: input.eventId ?? null,
      eventName: input.eventName ?? null,
      summary: input.summary,
      details: input.details
    };

    await writeLogsToDisk([entry, ...logs].slice(0, maxLogs));
    return entry;
  });

  logQueue = operation.then(
    () => undefined,
    () => undefined
  );

  return operation;
}

async function readLogsFromDisk(): Promise<OperationLogEntry[]> {
  const kv = getCloudflareKvNamespace();
  if (kv) {
    const raw = await kv.get(logKey);
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter(isOperationLogEntry) : [];
  }

  try {
    const raw = await readFile(logFile, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter(isOperationLogEntry) : [];
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return [];
    }

    throw error;
  }
}

async function writeLogsToDisk(logs: OperationLogEntry[]): Promise<void> {
  const kv = getCloudflareKvNamespace();
  if (kv) {
    await kv.put(logKey, `${JSON.stringify(logs, null, 2)}\n`);
    return;
  }

  await mkdir(dataDir, { recursive: true });
  const tempFile = path.join(dataDir, `operation-logs.${process.pid}.${Date.now()}.tmp`);
  await writeFile(tempFile, `${JSON.stringify(logs, null, 2)}\n`, "utf8");
  await rename(tempFile, logFile);
}

function isOperationLogEntry(value: unknown): value is OperationLogEntry {
  if (!value || typeof value !== "object") {
    return false;
  }

  const entry = value as Partial<OperationLogEntry>;
  return (
    typeof entry.id === "string" &&
    typeof entry.createdAt === "string" &&
    typeof entry.action === "string" &&
    typeof entry.summary === "string" &&
    Boolean(entry.actor)
  );
}
