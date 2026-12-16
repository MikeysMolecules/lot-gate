import { test } from "node:test";
import assert from "node:assert/strict";
import { checkAndLog, validateTransition, signOff, saveLot, getState, actionSummary } from "../src/run.ts";
import { loadEvidence, buildSignoff, validateLotFields, PROPS, type JiraApi } from "../src/jira.ts";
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
const fullProps = () => ({ [PROPS.lot]: sample("pass/lot-fields.json"), [PROPS.signoffs]: signed() });
const deps = (jira: JiraApi, store = mockKvs().store) => ({ store, jira, now: () => NOW });

test("loadEvidence picks COA and label JSON by name and flags unreadable files", async () => {
  const j = mockJira({ ...passFiles(), "COA-draft.json": "{not json", "huge-label.json": "x".repeat(300 * 1024) });
  const e = await loadEvidence(j.api, "LOT-1");
  assert.deepEqual(e.coaDocs.map(d => d.fileName), ["coa-SAMPLE-A1207.json", "COA-draft.json"]);
  assert.ok(e.coaDocs[1].parseError);
  assert.match(e.labelDocs[1].parseError!, /256 KB/);
});

test("checkAndLog: full pass logs a comment, the last run property and an audit entry", async () => {
  const j = mockJira(passFiles(), fullProps()); const { store, data } = mockKvs();
  const r = await checkAndLog(deps(j.api, store), "lot-1", "panel", "qa-1");
  assert.ok(r.ok); assert.equal(r.ok && r.report.verdict, "RELEASE"); assert.equal(r.ok && r.logged, true);
  assert.equal(j.comments.length, 1); assert.equal((j.props.get(PROPS.last) as any).verdict, "RELEASE");
  assert.equal((data.get("audit:LOT-1") as any[])[0].event, "check");
  assert.ok([...data.keys()].some(k => k.startsWith("pred:LOT-1:")));
  const s = actionSummary((r as any).report); assert.equal(s.verdict, "RELEASE"); assert.equal(s.sampleData, true);
});

test("checkAndLog: bad key and hourly cap stop the run before evidence is read", async () => {
  const j = mockJira(passFiles(), fullProps());
  assert.equal(((await checkAndLog(deps(j.api), "nope", "rovo", null)) as any).error.code, "BAD_ISSUE_KEY");
  const { store } = mockKvs({ ["cap:LOT:" + NOW.toISOString().slice(0, 13)]: DEFAULT_HOURLY_CAP });
  const r = await checkAndLog(deps(j.api, store), "LOT-1", "rovo", null);
  assert.equal((r as any).error.code, "HOURLY_CAP_EXCEEDED"); assert.equal(j.reads(), 0);
});

test("checkAndLog fails closed when Jira or the prediction store is down", async () => {
  const bad = mockJira(passFiles(), fullProps(), { failRead: true });
  assert.equal(((await checkAndLog(deps(bad.api), "LOT-1", "panel", null)) as any).error.code, "EVIDENCE_UNAVAILABLE");
  const { store } = mockKvs({}, { fail: true });
  assert.equal(((await checkAndLog(deps(mockJira(passFiles(), fullProps()).api, store), "LOT-1", "panel", null)) as any).error.code, "CAP_STORE_UNAVAILABLE");
});

test("workflow validator allows a passing lot and blocks a failing one with the failed checks", async () => {
  assert.deepEqual(await validateTransition(deps(mockJira(passFiles(), fullProps()).api), "LOT-1"), { result: true });
  const files = { ...passFiles(), "label-SAMPLE-A1207.json": txt("hold/label-SAMPLE-A1207-overclaim.json") };
  const v = await validateTransition(deps(mockJira(files, fullProps()).api), "LOT-1");
  assert.equal(v.result, false); assert.match(v.errorMessage!, /LG-LABEL/);
  const down = await validateTransition(deps(mockJira(passFiles(), fullProps(), { failRead: true }).api), "LOT-1");
  assert.equal(down.result, false);
});

test("sign off binds to the attached COA and refuses the same person twice", async () => {
  const j = mockJira(passFiles(), { [PROPS.lot]: sample("pass/lot-fields.json") }); const d = deps(j.api);
  assert.ok((await signOff(d, "LOT-1", "qa", "user-a")).ok);
  const so = j.props.get(PROPS.signoffs) as any;
  assert.equal(so.QA.coaHash, sha256(coaText)); assert.equal(so.QA.at, NOW.toISOString());
  assert.equal(((await signOff(d, "LOT-1", "PRODUCTION", "user-a")) as any).error.code, "SAME_SIGNER");
  assert.equal(((await signOff(d, "LOT-1", "CEO", "user-b")) as any).error.code, "BAD_ROLE");
  assert.equal(((await signOff(d, "LOT-1", "QA", undefined)) as any).error.code, "NO_USER");
  assert.equal((buildSignoff({ ...evidence(), coaDocs: [] }, "QA", "x", NOW) as any).error.code, "NO_COA");
});

test("lot record save validates input; getState returns record, sign offs and audit", async () => {
  assert.equal((validateLotFields({ lotNumber: "X" }) as any).ok, false);
  const j = mockJira(passFiles()); const d = deps(j.api);
  const r = await saveLot(d, "LOT-1", { lotNumber: " sample-a1207 ", productCode: "sample-mag-chew", mfgDate: "2026-12-01", expiryDate: "2028-11-30" }, "u1");
  assert.ok(r.ok);
  const s: any = await getState(d, "LOT-1");
  assert.equal(s.lot.lotNumber, "SAMPLE-A1207"); assert.equal(s.lot.productCode, "SAMPLE-MAG-CHEW");
  assert.equal(s.audit[0].event, "lot-saved"); assert.deepEqual(s.signoffs, {});
});
