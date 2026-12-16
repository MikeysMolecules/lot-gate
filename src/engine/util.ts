import { createHash } from "node:crypto";

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const DAY = 86400000;

export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(stableJson).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v as object).sort().map(k => JSON.stringify(k) + ":" + stableJson((v as Record<string, unknown>)[k])).join(",") + "}";
  return JSON.stringify(v) ?? "null";
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
export function parseDate(s: unknown): Date | null {
  if (typeof s !== "string") return null;
  const m = DATE_RE.exec(s.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? d : null;
}
export function parseInstant(s: unknown): Date | null {
  if (typeof s !== "string") return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t) : null;
}
export const addMonths = (d: Date, n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, d.getUTCDate()));
export const normUnit = (u: unknown) => typeof u === "string" ? u.trim().toLowerCase().replace(/µg|μg|ug/g, "mcg").replace(/\s+/g, "") : "";
export const normKey = (s: unknown) => typeof s === "string" ? s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") : "";
export const fmt = (n: number) => String(+n.toFixed(4));

export type Parsed = { kind: "num"; value: number; lessThan: boolean } | { kind: "absent" } | { kind: "present" } | { kind: "bad" };
// Lab results arrive as numbers, "<10" style reporting limits, or words like "Negative" and "ND".
export function parseResult(v: unknown): Parsed {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? { kind: "num", value: v, lessThan: false } : { kind: "bad" };
  if (typeof v !== "string") return { kind: "bad" };
  const s = v.trim().toLowerCase();
  if (/^(negative|neg|absent|not detected|none detected|nd)$/.test(s)) return { kind: "absent" };
  if (/^(positive|pos|present|detected)$/.test(s)) return { kind: "present" };
  const m = /^(<|less than)?\s*(\d+(?:\.\d+)?)$/.exec(s);
  return m ? { kind: "num", value: parseFloat(m[2]), lessThan: !!m[1] } : { kind: "bad" };
}
