import path from "node:path";
import { fileURLToPath } from "node:url";

const isWorkerRuntime = process.env.TENNIS_API_RUNTIME === "worker";
const currentFilePath =
  !isWorkerRuntime && typeof import.meta.url === "string" ? fileURLToPath(import.meta.url) : "";
const storageDir = currentFilePath ? path.dirname(currentFilePath) : "";
const apiRootDir = storageDir ? path.resolve(storageDir, "..", "..") : ".";

export function getApiRootDir(): string {
  return apiRootDir;
}

export function getDataDir(): string {
  if (isWorkerRuntime) {
    return "cloudflare-kv";
  }

  return process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(apiRootDir, "data");
}
