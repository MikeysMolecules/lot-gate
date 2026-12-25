import { takeRunSlot, projectOf, type KvsLike } from "./engine/cap";
import { makePrediction, lockPrediction, finalize, reportToAdf, failedIds, summaryLine } from "./engine/gate";
import { appendAudit, readAudit, checkAudit } from "./engine/audit";
import { SAMPLE_LOT_FIELDS } from "./engine/specs";
import { loadEvidence, buildSignoff, validateLotFields, asLotFields, asSignoffs, PROPS, lotKvsKey, signoffsKvsKey, type JiraApi } from "./jira";
import type { Evidence, Fail, LotReport } from "./engine/types";

export interface Deps { store: KvsLike; jira: JiraApi; now?: () => Date; runId?: () => string; }
const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$/;
const fail = (code: string, message: string): Fail => ({ ok: false, error: { code, message } });
const nowOf = (d: Deps) => d.now ? d.now() : new Date();
export function normIssueKey(k: unknown): string | null {
  const s = typeof k === "string" ? k.trim().toUpperCase() : "";
  return ISSUE_KEY_RE.test(s) ? s : null;
}

// Order: hourly cap, load evidence, lock the prediction, run the checks, then log comment, issue property and audit.
export async function checkAndLog(d: Deps, rawKey: unknown, source: string, actor: string | null): Promise<{ ok: true; report: LotReport; logged: boolean } | Fail> {
  const key = normIssueKey(rawKey);
  if (!key) return fail("BAD_ISSUE_KEY", "Give a Jira issue key such as LOT-12.");
  const slot = await takeRunSlot(d.store, projectOf(key), nowOf(d));
  if (!slot.ok) return fail(slot.error.code, slot.error.message);
  let e: Evidence;
  try { e = await loadEvidence(d.jira, d.store, key); }
  catch { return fail("EVIDENCE_UNAVAILABLE", "Lot Gate could not read the issue, its attachments or its lot record, so the lot stays on hold."); }
  const prediction = makePrediction(e, nowOf(d));
  const runId = d.runId ? d.runId() : prediction.lockedAt + "-" + Math.random().toString(36).slice(2, 8);
  try { await lockPrediction(d.store, key, runId, prediction); }
  catch { return fail("PREDICTION_LOCK_FAILED", "Lot Gate could not lock its prediction before checking, so it did not run."); }
  const report = finalize(e, prediction, nowOf(d));
  const [c, p, a] = await Promise.all([
    d.jira.comment(key, reportToAdf(report, source)).catch(() => false),
    d.jira.setProp(key, PROPS.last, report).catch(() => false),
    appendAudit(d.store, key, checkAudit(report, source, actor)).then(() => true, () => false),
  ]);
  return { ok: true, report, logged: c && p && a };
}

export async function validateTransition(d: Deps, rawKey: unknown): Promise<{ result: boolean; errorMessage?: string }> {
  try {
    const r = await checkAndLog(d, rawKey, "transition", null);
    if (!r.ok) return { result: false, errorMessage: "Lot Gate held this lot: " + r.error.message };
    if (r.report.verdict === "RELEASE") return { result: true };
    return { result: false, errorMessage: "Lot Gate HOLD. Failed: " + failedIds(r.report).join(", ") + ". Open the Lot Gate panel for details." };
  } catch {
    return { result: false, errorMessage: "Lot Gate could not verify this lot, so it stays on hold." };
  }
}

export async function signOff(d: Deps, rawKey: unknown, role: unknown, accountId: unknown): Promise<{ ok: true; message: string } | Fail> {
  const key = normIssueKey(rawKey);
  if (!key) return fail("BAD_ISSUE_KEY", "No issue in context.");
  if (typeof accountId !== "string" || !accountId) return fail("NO_USER", "Sign offs must come from a signed in Jira user.");
  let e: Evidence;
  try { e = await loadEvidence(d.jira, d.store, key); } catch { return fail("EVIDENCE_UNAVAILABLE", "Lot Gate could not read this issue."); }
  const s = buildSignoff(e, role, accountId, nowOf(d));
  if (!s.ok) return s;
  if (!(await d.store.set(signoffsKvsKey(key), s.signoffs).then(() => true, () => false))) return fail("WRITE_FAILED", "The sign off could not be saved.");
  await appendAudit(d.store, key, { at: s.signoffs[s.role].at, event: "signoff", actor: accountId, role: s.role }).catch(() => 0);
  return { ok: true, message: s.role + " sign off recorded against " + s.coaFile + "." };
}

export async function saveLot(d: Deps, rawKey: unknown, input: unknown, actor: string | null): Promise<{ ok: true; message: string } | Fail> {
  const key = normIssueKey(rawKey);
  if (!key) return fail("BAD_ISSUE_KEY", "No issue in context.");
  const v = validateLotFields(input);
  if (!v.ok) return v;
  if (!(await d.store.set(lotKvsKey(key), v.lot).then(() => true, () => false))) return fail("WRITE_FAILED", "The lot record could not be saved.");
  await appendAudit(d.store, key, { at: nowOf(d).toISOString(), event: "lot-saved", actor }).catch(() => 0);
  return { ok: true, message: "Lot record saved for " + v.lot.lotNumber + "." };
}

export const loadSampleLot = async (d: Deps, rawKey: unknown, actor: string | null) => {
  const r = await saveLot(d, rawKey, SAMPLE_LOT_FIELDS, actor);
  return r.ok ? { ok: true as const, message: "Sample lot record saved. Attach samples/pass/coa-SAMPLE-A1207.json and samples/pass/label-SAMPLE-A1207.json from the repo, sign off as QA and as Production (two people), then run the check." } : r;
};

export async function getState(d: Deps, rawKey: unknown) {
  const key = normIssueKey(rawKey);
  if (!key) return { error: "No issue in context." };
  const [last, lot, sig, audit] = await Promise.all([d.jira.getProp(key, PROPS.last), d.store.get(lotKvsKey(key)), d.store.get(signoffsKvsKey(key)), readAudit(d.store, key)]);
  return { last: last ?? null, lot: asLotFields(lot), signoffs: asSignoffs(sig), audit };
}

export function actionSummary(r: LotReport) {
  return { verdict: r.verdict, lotNumber: r.lotNumber, productCode: r.productCode, message: summaryLine(r), prediction: r.prediction.verdict, predictionHeld: r.predictionHeld,
    failed: r.checks.filter(c => c.status === "FAIL").map(c => ({ id: c.id, title: c.title, details: c.details })), proofHash: r.proofHash, sampleData: r.sample };
}

export type IssueAccessCheck = (issueKey: string) => Promise<{ ok: boolean; status?: number }>;

// LG-02: Verify caller has browse access to the target issue as the user and fail closed on missing identity or non-2xx.
export async function verifyRovoCallerAccess(
  rawKey: unknown,
  accountId: unknown,
  checkIssueAsUser: IssueAccessCheck,
): Promise<{ ok: true; key: string; actor: string } | Fail> {
  const key = normIssueKey(rawKey);
  if (!key) return fail("BAD_ISSUE_KEY", "Give a Jira issue key such as LOT-12.");
  const actor = typeof accountId === "string" ? accountId.trim() : "";
  if (!actor) return fail("FORBIDDEN", "Not found or no access to this issue.");
  let res: { ok: boolean; status?: number };
  try {
    res = await checkIssueAsUser(key);
  } catch {
    return fail("FORBIDDEN", "Not found or no access to this issue.");
  }
  if (!res || !res.ok) return fail("FORBIDDEN", "Not found or no access to this issue.");
  return { ok: true, key, actor };
}

export async function runCheckLotAction(d: Deps, rawKey: unknown, accountId: unknown, checkIssueAsUser: IssueAccessCheck) {
  const auth = await verifyRovoCallerAccess(rawKey, accountId, checkIssueAsUser);
  if (!auth.ok) return { error: auth.error.code, message: auth.error.message };
  const r = await checkAndLog(d, auth.key, "rovo", auth.actor);
  return r.ok ? actionSummary(r.report) : { error: r.error.code, message: r.error.message };
}

export async function runGetAuditAction(d: Deps, rawKey: unknown, accountId: unknown, checkIssueAsUser: IssueAccessCheck) {
  const auth = await verifyRovoCallerAccess(rawKey, accountId, checkIssueAsUser);
  if (!auth.ok) return { error: auth.error.code, message: auth.error.message };
  return { issueKey: auth.key, entries: await readAudit(d.store, auth.key, 20) };
}
