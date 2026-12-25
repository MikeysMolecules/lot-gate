import { test } from "node:test";
import assert from "node:assert/strict";
import { checkAndLog, validateTransition, signOff, saveLot, getState, actionSummary, runCheckLotAction, runGetAuditAction } from "../src/run.ts";
import { loadEvidence, buildSignoff, validateLotFields, PROPS, lotKvsKey, signoffsKvsKey, type JiraApi } from "../src/jira.ts";
import { DEFAULT_HOURLY_CAP } from "../src/engine/cap.ts";
import { sha256 } from "../src/engine/util.ts";
import { sample, mockKvs, NOW, evidence } from "./helpers.ts";

function mockJira(files: Record<string, string>, props: Record<string, unknown> = {}, opts: { failRead?: boolean } = {}) {
  const comments: unknown[] = [], p = new Map(Object.entries(props)); let reads = 0;
  const names = Object.keys(files);
  const api: JiraApi = {
    async attachments() { reads++; if (opts.failRead) throw new Error("403"); return names.map((n, i) => ({ id: String(i), filename: n, size: files[n].length })); },
    async attachmentText(id) { return files[names[+id]] ?? null; },
    async getProp(_k, prop) { return p.has(prop) ? structuredClone(p.get(prop)) : null; },
    async setProp(_k, prop, v) { p.set(prop, structuredClone(v)); return true; },
    async comment(_k, adf) { comments.push(adf); return true; },
  };
  return { api, comments, props: p, reads: () => reads };
}
const txt = (p: string) => JSON.stringify(sample(p));
const coaText = txt("pass/coa-SAMPLE-A1207.json");
const passFiles = () => ({ "coa-SAMPLE-A1207.json": coaText, "label-SAMPLE-A1207.json": txt("pass/label-SAMPLE-A1207.json"), "photo.png": "x" });
const signed = () => ({ QA: { accountId: "qa-1", at: "2026-12-16T14:00:00Z", coaHash: sha256(coaText) }, PRODUCTION: { accountId: "prod-1", at: "2026-12-16T15:00:00Z", coaHash: sha256(coaText) } });
const fullKvsSeed = (key = "LOT-1") => ({ [lotKvsKey(key)]: sample("pass/lot-fields.json"), [signoffsKvsKey(key)]: signed() });
const deps = (jira: JiraApi, store = mockKvs(fullKvsSeed()).store) => ({ store, jira, now: () => NOW });

test("loadEvidence picks COA and label JSON by name and flags unreadable files", async () => {
  const j = mockJira({ ...passFiles(), "COA-draft.json": "{not json", "huge-label.json": "x".repeat(300 * 1024) });
  const { store } = mockKvs(fullKvsSeed());
  const e = await loadEvidence(j.api, store, "LOT-1");
  assert.deepEqual(e.coaDocs.map(d => d.fileName), ["coa-SAMPLE-A1207.json", "COA-draft.json"]);
  assert.ok(e.coaDocs[1].parseError);
  assert.match(e.labelDocs[1].parseError!, /256 KB/);
});

test("checkAndLog: full pass logs a comment, the last run property and an audit entry", async () => {
  const j = mockJira(passFiles()); const { store, data } = mockKvs(fullKvsSeed());
  const r = await checkAndLog(deps(j.api, store), "lot-1", "panel", "qa-1");
  assert.ok(r.ok); assert.equal(r.ok && r.report.verdict, "RELEASE"); assert.equal(r.ok && r.logged, true);
  assert.equal(j.comments.length, 1); assert.equal((j.props.get(PROPS.last) as any).verdict, "RELEASE");
  assert.equal((data.get("audit:LOT-1") as any[])[0].event, "check");
  assert.ok([...data.keys()].some(k => k.startsWith("pred:LOT-1:")));
  const s = actionSummary((r as any).report); assert.equal(s.verdict, "RELEASE"); assert.equal(s.sampleData, true);
});

test("checkAndLog: bad key and hourly cap stop the run before evidence is read", async () => {
  const j = mockJira(passFiles());
  assert.equal(((await checkAndLog(deps(j.api), "nope", "rovo", null)) as any).error.code, "BAD_ISSUE_KEY");
  const { store } = mockKvs({ ...fullKvsSeed(), ["cap:LOT:" + NOW.toISOString().slice(0, 13)]: DEFAULT_HOURLY_CAP });
  const r = await checkAndLog(deps(j.api, store), "LOT-1", "rovo", null);
  assert.equal((r as any).error.code, "HOURLY_CAP_EXCEEDED"); assert.equal(j.reads(), 0);
});

test("checkAndLog fails closed when Jira or the prediction store is down", async () => {
  const bad = mockJira(passFiles(), {}, { failRead: true });
  assert.equal(((await checkAndLog(deps(bad.api), "LOT-1", "panel", null)) as any).error.code, "EVIDENCE_UNAVAILABLE");
  const { store } = mockKvs({}, { fail: true });
  assert.equal(((await checkAndLog(deps(mockJira(passFiles()).api, store), "LOT-1", "panel", null)) as any).error.code, "CAP_STORE_UNAVAILABLE");
});

test("workflow validator allows a passing lot and blocks a failing one with the failed checks", async () => {
  assert.deepEqual(await validateTransition(deps(mockJira(passFiles()).api), "LOT-1"), { result: true });
  const files = { ...passFiles(), "label-SAMPLE-A1207.json": txt("hold/label-SAMPLE-A1207-overclaim.json") };
  const v = await validateTransition(deps(mockJira(files).api), "LOT-1");
  assert.equal(v.result, false); assert.match(v.errorMessage!, /LG-LABEL/);
  const down = await validateTransition(deps(mockJira(passFiles(), {}, { failRead: true }).api), "LOT-1");
  assert.equal(down.result, false);
});

test("sign off binds to the attached COA, writes to Forge KVS (not issue properties), and refuses the same person twice", async () => {
  const j = mockJira(passFiles());
  const { store, data } = mockKvs({ [lotKvsKey("LOT-1")]: sample("pass/lot-fields.json") });
  const d = deps(j.api, store);
  assert.ok((await signOff(d, "LOT-1", "qa", "user-a")).ok);
  assert.equal(j.props.has(PROPS.signoffs), false, "sign-offs must NOT be written to user-editable Jira issue properties");
  const so = data.get(signoffsKvsKey("LOT-1")) as any;
  assert.equal(so.QA.coaHash, sha256(coaText)); assert.equal(so.QA.at, NOW.toISOString());
  assert.equal(((await signOff(d, "LOT-1", "PRODUCTION", "user-a")) as any).error.code, "SAME_SIGNER");
  assert.equal(((await signOff(d, "LOT-1", "CEO", "user-b")) as any).error.code, "BAD_ROLE");
  assert.equal(((await signOff(d, "LOT-1", "QA", undefined)) as any).error.code, "NO_USER");
  assert.equal((buildSignoff({ ...evidence(), coaDocs: [] }, "QA", "x", NOW) as any).error.code, "NO_COA");
});

test("lot record save validates input and stores in Forge KVS; getState returns record, sign offs and audit", async () => {
  assert.equal((validateLotFields({ lotNumber: "X" }) as any).ok, false);
  const j = mockJira(passFiles());
  const { store, data } = mockKvs();
  const d = deps(j.api, store);
  const r = await saveLot(d, "LOT-1", { lotNumber: " sample-a1207 ", productCode: "sample-mag-chew", mfgDate: "2026-12-01", expiryDate: "2028-11-30" }, "u1");
  assert.ok(r.ok);
  assert.equal(j.props.has(PROPS.lot), false, "lot record must NOT be written to user-editable Jira issue properties");
  assert.equal((data.get(lotKvsKey("LOT-1")) as any).lotNumber, "SAMPLE-A1207");
  const s: any = await getState(d, "LOT-1");
  assert.equal(s.lot.lotNumber, "SAMPLE-A1207"); assert.equal(s.lot.productCode, "SAMPLE-MAG-CHEW");
  assert.equal(s.audit[0].event, "lot-saved"); assert.deepEqual(s.signoffs, {});
});

test("LG-01: forged sign-offs and lot records in Jira issue properties are ignored; transition stays HOLD", async () => {
  // Attacker writes fake sign-offs and lot record directly to editable Jira issue properties while KVS is empty.
  const forgedProps = { [PROPS.lot]: sample("pass/lot-fields.json"), [PROPS.signoffs]: signed() };
  const j = mockJira(passFiles(), forgedProps);
  const { store } = mockKvs();
  const e = await loadEvidence(j.api, store, "LOT-1");
  assert.equal(e.lot, null);
  assert.deepEqual(e.signoffs, {});
  const v = await validateTransition(deps(j.api, store), "LOT-1");
  assert.equal(v.result, false, "forged Jira issue properties must not unlock RELEASE");
});

test("LG-02: both Rovo actions fail closed when caller lacks browse access or identity, and succeed when authorized", async () => {
  const j = mockJira(passFiles());
  const { store } = mockKvs({ ...fullKvsSeed(), "audit:LOT-1": [{ at: NOW.toISOString(), event: "lot-saved", actor: "qa-1" }] });
  const d = deps(j.api, store);

  // Missing accountId -> FORBIDDEN, zero Jira evidence reads
  const noUserCheck: any = await runCheckLotAction(d, "LOT-1", null, async () => ({ ok: true, status: 200 }));
  assert.equal(noUserCheck.error, "FORBIDDEN");
  const noUserAudit: any = await runGetAuditAction(d, "LOT-1", "", async () => ({ ok: true, status: 200 }));
  assert.equal(noUserAudit.error, "FORBIDDEN");

  // Non-2xx (403/404) asUser -> FORBIDDEN
  const deniedCheck: any = await runCheckLotAction(d, "LOT-1", "user-outsider", async () => ({ ok: false, status: 404 }));
  assert.equal(deniedCheck.error, "FORBIDDEN");
  const deniedAudit: any = await runGetAuditAction(d, "LOT-1", "user-outsider", async () => ({ ok: false, status: 403 }));
  assert.equal(deniedAudit.error, "FORBIDDEN");

  // Error thrown by asUser -> FORBIDDEN (fail closed)
  const errCheck: any = await runCheckLotAction(d, "LOT-1", "user-outsider", async () => { throw new Error("net"); });
  assert.equal(errCheck.error, "FORBIDDEN");
  const errAudit: any = await runGetAuditAction(d, "LOT-1", "user-outsider", async () => { throw new Error("net"); });
  assert.equal(errAudit.error, "FORBIDDEN");
  assert.equal(j.reads(), 0, "unauthorized Rovo calls must never read issue evidence");

  // Authorized caller -> succeeds
  const okAudit: any = await runGetAuditAction(d, "LOT-1", "qa-1", async () => ({ ok: true, status: 200 }));
  assert.equal(okAudit.issueKey, "LOT-1");
  assert.equal(okAudit.entries.length, 1);
  const okCheck: any = await runCheckLotAction(d, "LOT-1", "qa-1", async () => ({ ok: true, status: 200 }));
  assert.equal(okCheck.verdict, "RELEASE");
});
