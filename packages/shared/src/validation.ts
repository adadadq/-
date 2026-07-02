export function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

export function normalizeRequiredText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
