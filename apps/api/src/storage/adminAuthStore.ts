import crypto from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { getDataDir } from "./dataPaths.js";
import { getCloudflareKvNamespace } from "./cloudflareStore.js";

export interface StoredAdminCredential {
  username: string;
  passwordHash: string;
  passwordSalt: string;
  updatedAt: string;
}

const dataDir = getDataDir();
const adminAuthFile = path.join(dataDir, "admin-auth.json");
const adminAuthKey = "admin-auth.json";

let adminAuthQueue = Promise.resolve();

export async function readStoredAdminCredential(): Promise<StoredAdminCredential | null> {
  await adminAuthQueue;
  return readStoredAdminCredentialFromDisk();
}

export async function writeStoredAdminCredential(
  credential: StoredAdminCredential
): Promise<StoredAdminCredential> {
  const operation = adminAuthQueue.then(async () => {
    const kv = getCloudflareKvNamespace();
    if (kv) {
      await kv.put(adminAuthKey, `${JSON.stringify(credential, null, 2)}\n`);
      return credential;
    }

    await mkdir(dataDir, { recursive: true });
    const tempFile = path.join(dataDir, `admin-auth.${process.pid}.${Date.now()}.tmp`);
    await writeFile(tempFile, `${JSON.stringify(credential, null, 2)}\n`, "utf8");
    await rename(tempFile, adminAuthFile);
    return credential;
  });

  adminAuthQueue = operation.then(
    () => undefined,
    () => undefined
  );

  return operation;
}

export function hashAdminPassword(password: string, salt = crypto.randomBytes(16).toString("hex")) {
  const passwordHash = crypto
    .scryptSync(password, salt, 64)
    .toString("hex");

  return {
    passwordHash,
    passwordSalt: salt
  };
}

async function readStoredAdminCredentialFromDisk(): Promise<StoredAdminCredential | null> {
  const kv = getCloudflareKvNamespace();
  if (kv) {
    const raw = await kv.get(adminAuthKey);
    return raw ? normalizeStoredAdminCredential(JSON.parse(raw) as Partial<StoredAdminCredential>) : null;
  }

  try {
    const raw = await readFile(adminAuthFile, "utf8");
    return normalizeStoredAdminCredential(JSON.parse(raw) as Partial<StoredAdminCredential>);
  } catch (error) {
    if (isMissingFileError(error)) {
      return null;
    }

    throw error;
  }
}

function normalizeStoredAdminCredential(
  credential: Partial<StoredAdminCredential>
): StoredAdminCredential | null {
  if (
    typeof credential.username !== "string" ||
    typeof credential.passwordHash !== "string" ||
    typeof credential.passwordSalt !== "string" ||
    typeof credential.updatedAt !== "string"
  ) {
    return null;
  }

  const username = credential.username.trim();
  const passwordHash = credential.passwordHash.trim();
  const passwordSalt = credential.passwordSalt.trim();
  const updatedAt = credential.updatedAt.trim();

  if (!username || !passwordHash || !passwordSalt || Number.isNaN(new Date(updatedAt).getTime())) {
    return null;
  }

  return {
    username,
    passwordHash,
    passwordSalt,
    updatedAt
  };
}

function isMissingFileError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
