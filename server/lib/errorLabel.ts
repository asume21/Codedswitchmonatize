/**
 * What is safe to log about a failure: its kind and code, never its words.
 * A database error's message carries the query's values, such as an email and a password hash.
 */
export function errorLabel(error: unknown): string {
  const e = error as { name?: unknown; code?: unknown; cause?: { name?: unknown; code?: unknown } } | null | undefined;
  const plain = (value: unknown) => (typeof value === "string" && /^[\w-]{1,40}$/.test(value) ? value : "");
  return [plain(e?.name), plain(e?.code) || plain(e?.cause?.code)].filter(Boolean).join(" ") || "unknown error";
}
