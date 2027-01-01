export function isCatalogVariantId(value: unknown): value is string {
  return typeof value === "string" && /^v1_[0-9a-f]{64}$/u.test(value);
}
