import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import type { BackupListItem } from "@tennis-score/shared";
import { readDatabase, writeDatabase, type Database } from "./jsonStore.js";
import { getDataDir } from "./dataPaths.js";
import { getCloudflareKvNamespace } from "./cloudflareStore.js";

const dataDir = getDataDir();
const backupDir = path.join(dataDir, "backups");
const backupPrefix = "backups/";
const backupLimit = 30;

interface BackupFile {
  version: 1;
  type: "tennis-score-server-backup";
  id: string;
  createdAt: string;
  reason: string;
  database: Database;
}

export async function listBackups(): Promise<BackupListItem[]> {
  const kv = getCloudflareKvNamespace();
  if (kv) {
    const filenames = await listKvBackupFilenames();
    const backups = await Promise.all(filenames.map((filename) => readBackupMeta(filename)));

    return backups
      .filter((backup): backup is BackupListItem => Boolean(backup))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  await mkdir(backupDir, { recursive: true });
  const filenames = await readdir(backupDir);
  const backups = await Promise.all(
    filenames
      .filter((filename) => filename.endsWith(".json"))
      .map((filename) => readBackupMeta(filename))
  );

  return backups
    .filter((backup): backup is BackupListItem => Boolean(backup))
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

export async function createBackup(reason: string): Promise<BackupListItem> {
  const database = await readDatabase();
  const createdAt = new Date().toISOString();
  const id = `${compactDate(createdAt)}-${crypto.randomUUID().slice(0, 8)}`;
  const filename = `${id}.json`;
  const backup: BackupFile = {
    version: 1,
    type: "tennis-score-server-backup",
    id,
    createdAt,
    reason,
    database
  };
  const serialized = `${JSON.stringify(backup, null, 2)}\n`;
  const kv = getCloudflareKvNamespace();

  if (kv) {
    await kv.put(`${backupPrefix}${filename}`, serialized);
    await pruneOldBackups();

    return {
      id,
      filename,
      createdAt,
      reason,
      eventCount: database.events.length,
      sizeBytes: Buffer.byteLength(serialized, "utf8")
    };
  }

  await mkdir(backupDir, { recursive: true });
  const filePath = path.join(backupDir, filename);
  const tempFile = path.join(backupDir, `${filename}.${process.pid}.tmp`);

  await writeFile(tempFile, serialized, "utf8");
  await rename(tempFile, filePath);
  await pruneOldBackups();

  const fileStat = await stat(filePath);
  return {
    id,
    filename,
    createdAt,
    reason,
    eventCount: database.events.length,
    sizeBytes: fileStat.size
  };
}

export async function restoreBackup(backupId: string): Promise<{
  backup: BackupListItem;
  safetyBackup: BackupListItem;
  eventCount: number;
}> {
  const backup = await readBackupById(backupId);
  const safetyBackup = await createBackup(`恢复 ${formatBackupTime(backup.createdAt)} 前自动备份`);
  await writeDatabase(backup.database);
  const backupMeta = await readBackupMeta(`${backup.id}.json`);

  return {
    backup: backupMeta ?? {
      id: backup.id,
      filename: `${backup.id}.json`,
      createdAt: backup.createdAt,
      reason: backup.reason,
      eventCount: backup.database.events.length,
      sizeBytes: 0
    },
    safetyBackup,
    eventCount: backup.database.events.length
  };
}

async function readBackupById(backupId: string): Promise<BackupFile> {
  const safeId = backupId.replace(/[^a-zA-Z0-9-]/g, "");
  const kv = getCloudflareKvNamespace();
  const raw = kv
    ? await kv.get(`${backupPrefix}${safeId}.json`)
    : await readFile(path.join(backupDir, `${safeId}.json`), "utf8");

  if (!raw) {
    throw new Error("备份文件不存在");
  }

  const parsed = JSON.parse(raw) as BackupFile;

  if (parsed.type !== "tennis-score-server-backup" || parsed.version !== 1) {
    throw new Error("备份文件格式不正确");
  }

  if (!isValidBackupDatabase(parsed.database)) {
    throw new Error("备份数据库结构不正确，已停止恢复");
  }

  return parsed;
}

function isValidBackupDatabase(database: unknown): database is Database {
  if (!database || typeof database !== "object") {
    return false;
  }

  const candidate = database as Partial<Database>;
  if (
    !Array.isArray(candidate.events) ||
    !Array.isArray(candidate.players) ||
    !Array.isArray(candidate.groups) ||
    !Array.isArray(candidate.matches)
  ) {
    return false;
  }

  const eventIds = new Set(candidate.events.map((event) => event.id));
  const playerIds = new Set(candidate.players.map((player) => player.id));
  const groupIds = new Set(candidate.groups.map((group) => group.id));

  return (
    candidate.events.every((event) => typeof event.id === "string" && typeof event.name === "string") &&
    candidate.players.every(
      (player) =>
        typeof player.id === "string" &&
        typeof player.eventId === "string" &&
        eventIds.has(player.eventId) &&
        typeof player.name === "string"
    ) &&
    candidate.groups.every(
      (group) =>
        typeof group.id === "string" &&
        typeof group.eventId === "string" &&
        eventIds.has(group.eventId) &&
        group.playerIds.every((playerId) => playerIds.has(playerId))
    ) &&
    candidate.matches.every(
      (match) =>
        typeof match.id === "string" &&
        typeof match.eventId === "string" &&
        typeof match.groupId === "string" &&
        eventIds.has(match.eventId) &&
        groupIds.has(match.groupId)
    )
  );
}

async function readBackupMeta(filename: string): Promise<BackupListItem | null> {
  try {
    const kv = getCloudflareKvNamespace();
    const raw = kv
      ? await kv.get(`${backupPrefix}${filename}`)
      : await readFile(path.join(backupDir, filename), "utf8");

    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw) as BackupFile;
    const sizeBytes = kv ? Buffer.byteLength(raw, "utf8") : (await stat(path.join(backupDir, filename))).size;

    if (parsed.type !== "tennis-score-server-backup" || parsed.version !== 1) {
      return null;
    }

    return {
      id: parsed.id,
      filename,
      createdAt: parsed.createdAt,
      reason: parsed.reason,
      eventCount: Array.isArray(parsed.database?.events) ? parsed.database.events.length : 0,
      sizeBytes
    };
  } catch (_error) {
    return null;
  }
}

async function pruneOldBackups(): Promise<void> {
  const backups = await listBackups();
  const expired = backups.slice(backupLimit);
  const kv = getCloudflareKvNamespace();

  if (kv) {
    await Promise.all(expired.map((backup) => kv.delete(`${backupPrefix}${backup.filename}`)));
    return;
  }

  await Promise.all(
    expired.map((backup) =>
      unlink(path.join(backupDir, backup.filename)).catch(() => undefined)
    )
  );
}

async function listKvBackupFilenames(): Promise<string[]> {
  const kv = getCloudflareKvNamespace();
  if (!kv) {
    return [];
  }

  const filenames: string[] = [];
  let cursor: string | undefined;

  do {
    const result = await kv.list({ prefix: backupPrefix, cursor, limit: 1000 });
    filenames.push(
      ...result.keys
        .map((key) => key.name)
        .filter((key) => key.endsWith(".json"))
        .map((key) => key.slice(backupPrefix.length))
    );
    cursor = result.list_complete === false ? result.cursor : undefined;
  } while (cursor);

  return filenames;
}

function compactDate(value: string): string {
  return value.replace(/\D/g, "").slice(0, 14);
}

function formatBackupTime(value: string): string {
  return new Date(value).toLocaleString("zh-CN", { hour12: false });
}
