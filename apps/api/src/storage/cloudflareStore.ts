export interface TennisKvListKey {
  name: string;
}

export interface TennisKvListResult {
  keys: TennisKvListKey[];
  list_complete?: boolean;
  cursor?: string;
}

export interface TennisKvNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; cursor?: string; limit?: number }): Promise<TennisKvListResult>;
}

let activeKv: TennisKvNamespace | null = null;

export function setCloudflareKvNamespace(namespace: TennisKvNamespace | null | undefined): void {
  activeKv = namespace ?? null;
}

export function getCloudflareKvNamespace(): TennisKvNamespace | null {
  return activeKv;
}

export function isCloudflareStorageEnabled(): boolean {
  return Boolean(activeKv);
}
