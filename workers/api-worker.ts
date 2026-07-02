import { httpServerHandler } from "cloudflare:node";
import { createServer } from "node:http";
import process from "node:process";
import { app } from "../apps/api/src/index.js";
import {
  setCloudflareKvNamespace,
  type TennisKvNamespace
} from "../apps/api/src/storage/cloudflareStore.js";

interface Env {
  TENNIS_DATA: TennisKvNamespace;
  ADMIN_USERNAME?: string;
  ADMIN_PASSWORD?: string;
  ADMIN_SESSION_SECRET?: string;
  CORS_ORIGINS?: string;
  API_JSON_LIMIT?: string;
  TENNIS_API_RUNTIME?: string;
}

const server = createServer(app);
const handler = httpServerHandler(server);

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    setCloudflareKvNamespace(env.TENNIS_DATA);
    syncProcessEnv(env);
    return handler.fetch(request, env, ctx);
  }
};

function syncProcessEnv(env: Env): void {
  process.env.TENNIS_API_RUNTIME = "worker";

  for (const key of [
    "ADMIN_USERNAME",
    "ADMIN_PASSWORD",
    "ADMIN_SESSION_SECRET",
    "CORS_ORIGINS",
    "API_JSON_LIMIT"
  ] as const) {
    const value = env[key];
    if (typeof value === "string") {
      process.env[key] = value;
    }
  }
}
