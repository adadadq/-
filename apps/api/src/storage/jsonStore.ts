import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { EventDetail, Group, Match, Player } from "@tennis-score/shared";
import { getDataDir } from "./dataPaths.js";
import { getCloudflareKvNamespace } from "./cloudflareStore.js";

export interface Database {
  events: EventDetail[];
  players: Player[];
  groups: Group[];
  matches: Match[];
}

const dataDir = getDataDir();
const dataFile = path.join(dataDir, "events.json");
const databaseKey = "events.json";

const emptyDatabase: Database = {
  events: [],
  players: [],
  groups: [],
  matches: []
};

let databaseQueue = Promise.resolve();

export async function readDatabase(): Promise<Database> {
  await databaseQueue;
  return readDatabaseFromDisk();
}

export async function writeDatabase(nextDatabase: Database): Promise<void> {
  const operation = databaseQueue.then(() => writeDatabaseToDisk(nextDatabase));
  databaseQueue = operation.then(
    () => undefined,
    () => undefined
  );

  await operation;
}

export async function updateDatabase(
  updater: (database: Database) => Database | Promise<Database>
): Promise<Database> {
  const operation = databaseQueue.then(async () => {
    const current = await readDatabaseFromDisk();
    const next = await updater(current);
    await writeDatabaseToDisk(next);
    return next;
  });

  databaseQueue = operation.then(
    () => undefined,
    () => undefined
  );

  return operation;
}

async function readDatabaseFromDisk(): Promise<Database> {
  const kv = getCloudflareKvNamespace();
  if (kv) {
    const raw = await kv.get(databaseKey);
    return raw ? normalizeDatabase(JSON.parse(raw) as Partial<Database>) : emptyDatabase;
  }

  try {
    const raw = await readFile(dataFile, "utf8");
    return normalizeDatabase(JSON.parse(raw) as Partial<Database>);
  } catch (error) {
    if (isMissingFileError(error)) {
      return emptyDatabase;
    }

    throw error;
  }
}

async function writeDatabaseToDisk(nextDatabase: Database): Promise<void> {
  const kv = getCloudflareKvNamespace();
  if (kv) {
    await kv.put(databaseKey, `${JSON.stringify(nextDatabase, null, 2)}\n`);
    return;
  }

  await mkdir(dataDir, { recursive: true });
  const tempFile = path.join(dataDir, `events.${process.pid}.${Date.now()}.tmp`);
  await writeFile(tempFile, `${JSON.stringify(nextDatabase, null, 2)}\n`, "utf8");
  await rename(tempFile, dataFile);
}

function isMissingFileError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function normalizeDatabase(database: Partial<Database>): Database {
  return {
    events: Array.isArray(database.events) ? database.events.map(normalizeEventDetail) : [],
    players: Array.isArray(database.players)
      ? database.players.map((player) => ({
          ...player,
          isSeed: player.isSeed === true,
          doublesLevel: normalizeDoublesLevel(player.doublesLevel),
          finalScore: normalizeOptionalFinalScore(player.finalScore)
        }))
      : [],
    groups: Array.isArray(database.groups) ? database.groups : [],
    matches: Array.isArray(database.matches) ? database.matches : []
  };
}

function normalizeEventDetail(event: EventDetail): EventDetail {
  const matchType = event.matchType === "doubles" ? "doubles" : "singles";
  const seasonMode = event.seasonMode === "two_term" ? "two_term" : "single";
  const seasonTerm =
    event.seasonTerm === "first_half" || event.seasonTerm === "second_half"
      ? event.seasonTerm
      : "single";

  return {
    ...event,
    matchType,
    seasonMode,
    seasonTerm: seasonMode === "two_term" ? seasonTerm : "single",
    seriesId: seasonMode === "two_term" ? event.seriesId || event.id : undefined,
    doublesCourtAllocation:
      matchType === "doubles"
        ? normalizeDoublesCourtAllocation(event.doublesCourtAllocation, event.courtCount)
        : undefined,
    leaderScoreEnabled: event.leaderScoreEnabled === true,
    leaderScorePasswordHash: event.leaderScorePasswordHash ?? "",
    leaderScorePasswordSalt: event.leaderScorePasswordSalt ?? "",
    leaderScoreExpiresAt: event.leaderScoreExpiresAt ?? null,
    leaderScoreUpdatedAt: event.leaderScoreUpdatedAt ?? null,
    leaderScoreSessionSecret: event.leaderScoreSessionSecret ?? ""
  };
}

function normalizeDoublesLevel(value: unknown) {
  return value === "A" || value === "B" || value === "C" ? value : undefined;
}

function normalizeOptionalFinalScore(value: unknown): number | null | undefined {
  if (value === null) {
    return null;
  }

  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function normalizeDoublesCourtAllocation(value: unknown, courtCount: number) {
  const allocation =
    value && typeof value === "object"
      ? (value as { A?: unknown; B?: unknown; C?: unknown })
      : {};
  const normalized = {
    A: normalizeNonNegativeInteger(allocation.A),
    B: normalizeNonNegativeInteger(allocation.B),
    C: normalizeNonNegativeInteger(allocation.C)
  };
  const total = normalized.A + normalized.B + normalized.C;

  if (total > 0 && total <= courtCount) {
    return normalized;
  }

  return buildDefaultDoublesCourtAllocation(courtCount);
}

function normalizeNonNegativeInteger(value: unknown): number {
  const numberValue = Number(value);
  return Number.isInteger(numberValue) && numberValue >= 0 ? numberValue : 0;
}

function buildDefaultDoublesCourtAllocation(courtCount: number) {
  const safeCourtCount = Number.isInteger(courtCount) && courtCount > 0 ? courtCount : 1;

  return {
    A: Math.max(1, safeCourtCount - 2),
    B: safeCourtCount >= 2 ? 1 : 0,
    C: safeCourtCount >= 3 ? 1 : 0
  };
}
