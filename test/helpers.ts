import { readFileSync } from "node:fs";
import { sha256, normKey } from "../src/engine/util.ts";
import type { CheckResult, Doc, Evidence } from "../src/engine/types.ts";
import type { KvsLike } from "../src/engine/cap.ts";

export const NOW = new Date("2026-12-17T15:00:00Z");
export const sample = (p: string) => JSON.parse(readFileSync(new URL("../samples/" + p, import.meta.url), "utf8"));
export function doc(fileName: string, data: unknown): Doc { const t = JSON.stringify(data); return { fileName, hash: sha256(t), data }; }
export function setResult(coa: any, analyte: string, value: unknown, unit?: string) {
  const r = coa.results.find((x: any) => normKey(x.analyte) === analyte);
  r.value = value; if (unit !== undefined) r.unit = unit;
}
export function evidence(m: { coa?: (c: any) => void; label?: (l: any) => void; lot?: (l: any) => void } = {}): Evidence {
  const coaData = sample("pass/coa-SAMPLE-A1207.json"), labelData = sample("pass/label-SAMPLE-A1207.json"), lot = sample("pass/lot-fields.json");
  m.coa?.(coaData); m.label?.(labelData); m.lot?.(lot);
  const coa = doc("coa-SAMPLE-A1207.json", coaData);
  return { issueKey: "LOT-1", lot, coaDocs: [coa], labelDocs: [doc("label-SAMPLE-A1207.json", labelData)], signoffs: {
    QA: { accountId: "qa-1", at: "2026-12-16T14:00:00Z", coaHash: coa.hash },
    PRODUCTION: { accountId: "prod-1", at: "2026-12-16T15:00:00Z", coaHash: coa.hash } } };
}
export const byId = (checks: CheckResult[], id: string) => checks.find(c => c.id === id)!;
export function mockKvs(seed: Record<string, unknown> = {}, opts: { fail?: boolean } = {}) {
  const data = new Map<string, unknown>(Object.entries(seed));
  const store: KvsLike = {
    async get(k) { if (opts.fail) throw new Error("kvs down"); return data.has(k) ? structuredClone(data.get(k)) : undefined; },
    async set(k, v, o) {
      if (opts.fail) throw new Error("kvs down");
      if (o?.keyPolicy === "FAIL_IF_EXISTS" && data.has(k)) { const e: any = new Error("Key already exists"); e.code = "CONFLICT"; throw e; }
      data.set(k, structuredClone(v));
    },
  };
  return { store, data };
}
