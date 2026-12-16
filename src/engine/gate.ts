import { sha256, stableJson } from "./util";
import { buildCtx, runChecks, DEFAULT_ROLES } from "./checks";
import { SAMPLE_SPECS, SAMPLE_NOTICE } from "./specs";
import type { KvsLike } from "./cap";
import type { Evidence, LotReport, Prediction, ProductSpec, Verdict } from "./types";

export function evidenceHashes(e: Evidence) {
  return { lot: e.lot ? sha256(stableJson(e.lot)) : null, coa: e.coaDocs.map(d => d.hash), label: e.labelDocs.map(d => d.hash), signoffs: sha256(stableJson(e.signoffs)) };
}

// Predict from what evidence is present, before reading any result. Locked in KVS before the checks run.
export function makePrediction(e: Evidence, now: Date, specs: Record<string, ProductSpec> = SAMPLE_SPECS): Prediction {
  const reasons: string[] = [];
  if (!e.lot) reasons.push("no lot record");
  if (e.coaDocs.length !== 1) reasons.push(e.coaDocs.length ? "more than one COA" : "no COA attached");
  if (e.labelDocs.length !== 1) reasons.push(e.labelDocs.length ? "more than one label" : "no label attached");
  const roles = (e.lot && specs[e.lot.productCode]?.requiredSignoffs) || DEFAULT_ROLES;
  for (const r of roles) if (!e.signoffs[r]) reasons.push("no " + r + " sign off");
  const verdict: Verdict = reasons.length ? "HOLD" : "RELEASE";
  const lockedAt = now.toISOString();
  return { verdict, reasons, lockedAt, hash: sha256(stableJson({ issueKey: e.issueKey, verdict, reasons, lockedAt, evidence: evidenceHashes(e) })) };
}

export const predKey = (issueKey: string, runId: string) => "pred:" + issueKey + ":" + runId;
export async function lockPrediction(store: KvsLike, issueKey: string, runId: string, p: Prediction): Promise<void> {
  await store.set(predKey(issueKey, runId), p, { keyPolicy: "FAIL_IF_EXISTS" });
}

export function finalize(e: Evidence, prediction: Prediction, now: Date, specs: Record<string, ProductSpec> = SAMPLE_SPECS): LotReport {
  const ctx = buildCtx(e, now, specs);
  const checks = runChecks(ctx);
  const verdict: Verdict = checks.every(c => c.status === "PASS") ? "RELEASE" : "HOLD";
  const body = {
    issueKey: e.issueKey, productCode: e.lot?.productCode ?? null, lotNumber: e.lot?.lotNumber ?? null,
    startedAt: prediction.lockedAt, finishedAt: now.toISOString(), prediction, verdict, predictionHeld: prediction.verdict === verdict,
    checks, evidence: { coa: ctx.coa?.fileName ?? null, label: ctx.label?.fileName ?? null }, sample: !!ctx.spec?.sample || !!ctx.coa?.sample,
  };
  return { ...body, proofHash: sha256(stableJson({ ...body, evidenceHashes: evidenceHashes(e) })) };
}

export const failedIds = (r: LotReport) => r.checks.filter(c => c.status === "FAIL").map(c => c.id);
export function summaryLine(r: LotReport): string {
  const f = failedIds(r);
  return f.length ? "HOLD: lot " + (r.lotNumber ?? "unknown") + " failed " + f.join(", ") + "." : "RELEASE: lot " + r.lotNumber + " passed all " + r.checks.length + " checks.";
}

const para = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
export function reportToAdf(r: LotReport, source: string) {
  const items = r.checks.map(c => ({ type: "listItem", content: [para((c.status + " " + c.id + " " + c.title + (c.status === "FAIL" ? ": " + c.details.slice(0, 4).join(" ") : "")).slice(0, 600))] }));
  return { type: "doc", version: 1, content: [
    { type: "paragraph", content: [{ type: "text", text: "Lot Gate " + r.verdict, marks: [{ type: "strong" }] }, { type: "text", text: " for lot " + (r.lotNumber ?? "unknown") + " (" + source + ")" }] },
    para("Prediction locked first: " + r.prediction.verdict + " at " + r.prediction.lockedAt + ", hash " + r.prediction.hash.slice(0, 16) + ". " + (r.predictionHeld ? "Prediction held." : "Prediction missed.")),
    { type: "bulletList", content: items },
    para("Proof hash " + r.proofHash),
    ...(r.sample ? [para(SAMPLE_NOTICE)] : []),
  ] };
}
