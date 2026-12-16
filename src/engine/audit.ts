import type { KvsLike } from "./cap";
import type { LotReport, Verdict } from "./types";

export interface AuditEntry { at: string; event: "check" | "signoff" | "lot-saved"; actor: string | null; source?: string; role?: string; prediction?: Verdict; verdict?: Verdict; predictionHeld?: boolean; failed?: string[]; proofHash?: string; }
export const AUDIT_MAX = 50;
export const auditKey = (issueKey: string) => "audit:" + issueKey;

export async function appendAudit(store: KvsLike, issueKey: string, entry: AuditEntry): Promise<number> {
  const cur = await store.get(auditKey(issueKey));
  const next = [entry, ...(Array.isArray(cur) ? cur as AuditEntry[] : [])].slice(0, AUDIT_MAX);
  await store.set(auditKey(issueKey), next);
  return next.length;
}
export async function readAudit(store: KvsLike, issueKey: string, limit = 10): Promise<AuditEntry[]> {
  const cur = await store.get(auditKey(issueKey));
  return (Array.isArray(cur) ? cur as AuditEntry[] : []).slice(0, limit);
}
export const checkAudit = (r: LotReport, source: string, actor: string | null): AuditEntry => ({
  at: r.finishedAt, event: "check", actor, source, prediction: r.prediction.verdict, verdict: r.verdict, predictionHeld: r.predictionHeld,
  failed: r.checks.filter(c => c.status === "FAIL").map(c => c.id), proofHash: r.proofHash,
});
