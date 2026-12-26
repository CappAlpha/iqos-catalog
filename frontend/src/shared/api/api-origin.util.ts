export function parseApiOrigin(value: string | undefined): string | null {
  if (!value || !/^https:\/\/[^/\\?#@\s]+\/?$/u.test(value)) return null;

  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}
