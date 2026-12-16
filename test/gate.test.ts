import { test } from "node:test";
import assert from "node:assert/strict";
import { makePrediction, lockPrediction, finalize, reportToAdf, failedIds, summaryLine, predKey } from "../src/engine/gate.ts";
import { appendAudit, readAudit, checkAudit, AUDIT_MAX } from "../src/engine/audit.ts";
import { evidence, setResult, sample, doc, mockKvs, NOW } from "./helpers.ts";

test("prediction RELEASE when all evidence is present, HOLD with reasons when not", () => {
  const p = makePrediction(evidence(), NOW);
  assert.equal(p.verdict, "RELEASE"); assert.deepEqual(p.reasons, []); assert.match(p.hash, /^[0-9a-f]{64}$/);
  const q = makePrediction({ ...evidence(), coaDocs: [], signoffs: {} }, NOW);
  assert.equal(q.verdict, "HOLD");
  assert.deepEqual(q.reasons, ["no COA attached", "no QA sign off", "no PRODUCTION sign off"]);
});

test("finalize: passing lot releases and the prediction holds", () => {
  const e = evidence(); const r = finalize(e, makePrediction(e, NOW), NOW);
  assert.equal(r.verdict, "RELEASE"); assert.equal(r.predictionHeld, true); assert.equal(r.sample, true);
  assert.equal(summaryLine(r), "RELEASE: lot SAMPLE-A1207 passed all 9 checks.");
});

test("finalize: complete but out of spec lot holds and the prediction is recorded as missed", () => {
  const e = evidence({ coa: c => setResult(c, "lead", 0.92) }); const r = finalize(e, makePrediction(e, NOW), NOW);
  assert.equal(r.prediction.verdict, "RELEASE"); assert.equal(r.verdict, "HOLD"); assert.equal(r.predictionHeld, false);
  assert.deepEqual(failedIds(r), ["LG-METALS"]);
});

test("proof hash is deterministic and changes when evidence changes", () => {
  const e = evidence(), p = makePrediction(e, NOW);
  assert.equal(finalize(e, p, NOW).proofHash, finalize(e, p, NOW).proofHash);
  const e2 = evidence({ coa: c => setResult(c, "cadmium", 0.9) });
  assert.notEqual(finalize(e2, makePrediction(e2, NOW), NOW).proofHash, finalize(e, p, NOW).proofHash);
});

test("prediction lock is write once", async () => {
  const { store, data } = mockKvs(); const p = makePrediction(evidence(), NOW);
  await lockPrediction(store, "LOT-1", "r1", p);
  assert.deepEqual(data.get(predKey("LOT-1", "r1")), p);
  await assert.rejects(lockPrediction(store, "LOT-1", "r1", { ...p, verdict: "HOLD" }));
  assert.equal((data.get(predKey("LOT-1", "r1")) as any).verdict, "RELEASE");
});

test("repo hold samples produce the expected holds", () => {
  const base = evidence();
  const coaLead = doc("coa-SAMPLE-A1207-lead-high.json", sample("hold/coa-SAMPLE-A1207-lead-high.json"));
  const e1 = { ...base, coaDocs: [coaLead], signoffs: { QA: { ...base.signoffs.QA, coaHash: coaLead.hash }, PRODUCTION: { ...base.signoffs.PRODUCTION, coaHash: coaLead.hash } } };
  assert.deepEqual(failedIds(finalize(e1, makePrediction(e1, NOW), NOW)), ["LG-METALS"]);
  const e2 = { ...base, labelDocs: [doc("label-SAMPLE-A1207-overclaim.json", sample("hold/label-SAMPLE-A1207-overclaim.json"))] };
  assert.deepEqual(failedIds(finalize(e2, makePrediction(e2, NOW), NOW)), ["LG-LABEL"]);
});

test("comment ADF names the verdict, failed checks, prediction and sample notice", () => {
  const e = evidence({ coa: c => setResult(c, "lead", 0.92) }); const r = finalize(e, makePrediction(e, NOW), NOW);
  const s = JSON.stringify(reportToAdf(r, "panel"));
  for (const t of ["Lot Gate ", "HOLD", "FAIL LG-METALS", "Prediction missed", "Proof hash", "Sample data"]) assert.ok(s.includes(t), t);
});

test("audit trail keeps the newest entries first and caps at 50", async () => {
  const { store } = mockKvs(); const e = evidence(); const r = finalize(e, makePrediction(e, NOW), NOW);
  for (let i = 0; i < AUDIT_MAX + 5; i++) await appendAudit(store, "LOT-1", { ...checkAudit(r, "panel", "u" + i) });
  const all = await readAudit(store, "LOT-1", 100);
  assert.equal(all.length, AUDIT_MAX); assert.equal(all[0].actor, "u54"); assert.equal(all[0].verdict, "RELEASE");
});
