import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCtx, runChecks } from "../src/engine/checks.ts";
import { SAMPLE_SPECS } from "../src/engine/specs.ts";
import { parseResult, parseDate, normUnit } from "../src/engine/util.ts";
import { evidence, setResult, byId, doc, NOW } from "./helpers.ts";
import type { Evidence } from "../src/engine/types.ts";

const run = (e: Evidence, now = NOW) => runChecks(buildCtx(e, now, SAMPLE_SPECS));
function expectFail(e: Evidence, id: string, re: RegExp, now = NOW) {
  const c = byId(run(e, now), id);
  assert.equal(c.status, "FAIL", id + " should fail");
  assert.ok(c.details.some(d => re.test(d)), id + " details: " + c.details.join(" | "));
}
const failing = (e: Evidence) => run(e).filter(c => c.status === "FAIL").map(c => c.id);

test("sample passing lot passes all nine checks", () => {
  const checks = run(evidence());
  assert.equal(checks.length, 9);
  assert.deepEqual(failing(evidence()), []);
});

test("parseResult reads numbers, reporting limits and words", () => {
  assert.deepEqual(parseResult(12.5), { kind: "num", value: 12.5, lessThan: false });
  assert.deepEqual(parseResult("<10"), { kind: "num", value: 10, lessThan: true });
  assert.deepEqual(parseResult("Negative"), { kind: "absent" });
  assert.deepEqual(parseResult("ND"), { kind: "absent" });
  assert.deepEqual(parseResult("Detected"), { kind: "present" });
  assert.deepEqual(parseResult("lots"), { kind: "bad" });
  assert.deepEqual(parseResult(-1), { kind: "bad" });
  assert.equal(parseDate("2026-02-30"), null);
  assert.ok(parseDate("2026-02-28"));
  assert.equal(normUnit("µg / serving"), "mcg/serving");
});

test("LG-LOT: missing record, bad lot code, unknown product", () => {
  expectFail({ ...evidence(), lot: null }, "LG-LOT", /No lot record/);
  expectFail(evidence({ lot: l => { l.lotNumber = "A1"; } }), "LG-LOT", /not a valid lot code/);
  expectFail(evidence({ lot: l => { l.productCode = "SAMPLE-NOPE"; } }), "LG-LOT", /No release spec/);
});

test("LG-DATES: future manufacture, expiry before manufacture, bad format", () => {
  expectFail(evidence({ lot: l => { l.mfgDate = "2027-01-05"; } }), "LG-DATES", /in the future/);
  expectFail(evidence({ lot: l => { l.expiryDate = "2026-11-01"; } }), "LG-DATES", /not after manufacture/);
  expectFail(evidence({ lot: l => { l.expiryDate = "11/30/2028"; } }), "LG-DATES", /not a real/);
});

test("LG-DATES: shelf life beyond stability data and too little shelf life left", () => {
  expectFail(evidence({ lot: l => { l.expiryDate = "2029-06-01"; } }), "LG-DATES", /more than 24 months/);
  expectFail(evidence(), "LG-DATES", /days of shelf life remain/, new Date("2028-06-01T00:00:00Z"));
});

test("LG-COA: none, two, unreadable, duplicate analyte, no results", () => {
  expectFail({ ...evidence(), coaDocs: [] }, "LG-COA", /No COA attached/);
  const e = evidence();
  expectFail({ ...e, coaDocs: [e.coaDocs[0], doc("coa-old.json", {})] }, "LG-COA", /Keep exactly one/);
  expectFail({ ...e, coaDocs: [{ fileName: "coa.json", hash: "x", data: null, parseError: "Unexpected token" }] }, "LG-COA", /could not be read/);
  expectFail(evidence({ coa: c => { c.results.push({ analyte: "LEAD", value: 0.1, unit: "mcg/serving" }); } }), "LG-COA", /twice/);
  expectFail(evidence({ coa: c => { c.results = []; } }), "LG-COA", /no results/);
});

test("LG-COA-MATCH: wrong lot, wrong product, dated before manufacture, future dated", () => {
  expectFail(evidence({ coa: c => { c.lotNumber = "SAMPLE-B9999"; } }), "LG-COA-MATCH", /COA is for lot SAMPLE-B9999/);
  expectFail(evidence({ coa: c => { c.productCode = "SAMPLE-MELA-CHEW"; } }), "LG-COA-MATCH", /COA is for product/);
  expectFail(evidence({ coa: c => { c.issuedAt = "2026-11-20"; } }), "LG-COA-MATCH", /before the lot was made/);
  expectFail(evidence({ coa: c => { c.issuedAt = "2026-12-30"; } }), "LG-COA-MATCH", /in the future/);
});

test("LG-POTENCY: below, above, reporting limit, missing, wrong unit", () => {
  expectFail(evidence({ coa: c => setResult(c, "magnesium", 85) }), "LG-POTENCY", /below the spec minimum of 90/);
  expectFail(evidence({ coa: c => setResult(c, "vitamin_d3", 40) }), "LG-POTENCY", /above the spec maximum of 37.5/);
  expectFail(evidence({ coa: c => setResult(c, "magnesium", "<5") }), "LG-POTENCY", /not a measured amount/);
  expectFail(evidence({ coa: c => { c.results = c.results.filter((r: any) => r.analyte !== "Vitamin D3"); } }), "LG-POTENCY", /Vitamin D3 is missing/);
  expectFail(evidence({ coa: c => setResult(c, "magnesium", 0.104, "g/serving") }), "LG-POTENCY", /reported in g\/serving/);
});

test("LG-MICRO: count over limit, pathogen positive, pathogen not clearly negative; ND and <10 pass", () => {
  expectFail(evidence({ coa: c => setResult(c, "total_aerobic_count", 25000) }), "LG-MICRO", /over the limit of 10000/);
  expectFail(evidence({ coa: c => setResult(c, "salmonella", "Positive") }), "LG-MICRO", /must be negative/);
  expectFail(evidence({ coa: c => setResult(c, "e_coli", "<10") }), "LG-MICRO", /must be negative/);
  const ok = byId(run(evidence({ coa: c => setResult(c, "yeast_mold", "ND") })), "LG-MICRO");
  assert.equal(ok.status, "PASS");
});

test("LG-METALS: lead over limit, unreadable value, reporting limit above the limit; ND passes", () => {
  expectFail(evidence({ coa: c => setResult(c, "lead", 0.92) }), "LG-METALS", /Lead is 0.92 mcg\/serving, over the limit of 0.5/);
  expectFail(evidence({ coa: c => setResult(c, "cadmium", "pending") }), "LG-METALS", /cannot be read/);
  expectFail(evidence({ coa: c => setResult(c, "mercury", "<1") }), "LG-METALS", /below 1 .*over the limit of 0.3/);
  assert.equal(byId(run(evidence()), "LG-METALS").status, "PASS");
});

test("LG-LABEL: overclaim, missing claim, extra claim, wrong printed lot and expiry, no label", () => {
  expectFail(evidence({ label: l => { l.claims[0].amount = 120; } }), "LG-LABEL", /Label claims 120 mg\/serving of Magnesium, but the formula is 100/);
  expectFail(evidence({ label: l => { l.claims = l.claims.slice(0, 1); } }), "LG-LABEL", /missing the Vitamin D3 claim/);
  expectFail(evidence({ label: l => { l.claims.push({ analyte: "Zinc", amount: 5, unit: "mg/serving" }); } }), "LG-LABEL", /zinc, which is not in the formula/);
  expectFail(evidence({ label: l => { l.lotNumber = "SAMPLE-A1208"; } }), "LG-LABEL", /prints lot SAMPLE-A1208/);
  expectFail(evidence({ label: l => { l.expiryDate = "2028-12-31"; } }), "LG-LABEL", /prints expiry/);
  expectFail({ ...evidence(), labelDocs: [] }, "LG-LABEL", /No label attached/);
});

test("LG-LABEL: COA in potency spec but under the label claim still holds", () => {
  const e = evidence({ coa: c => setResult(c, "magnesium", 95) });
  assert.equal(byId(run(e), "LG-POTENCY").status, "PASS");
  expectFail(e, "LG-LABEL", /COA shows 95 mg\/serving of Magnesium, below the 100 on the label/);
});

test("LG-SIGNOFF: missing, same person, stale COA, before COA, future", () => {
  const e = evidence();
  expectFail({ ...e, signoffs: { QA: e.signoffs.QA } }, "LG-SIGNOFF", /No PRODUCTION sign off/);
  expectFail({ ...e, signoffs: { ...e.signoffs, PRODUCTION: { ...e.signoffs.PRODUCTION, accountId: "qa-1" } } }, "LG-SIGNOFF", /same person/);
  expectFail({ ...e, signoffs: { ...e.signoffs, QA: { ...e.signoffs.QA, coaHash: "old" } } }, "LG-SIGNOFF", /different COA version/);
  expectFail({ ...e, signoffs: { ...e.signoffs, QA: { ...e.signoffs.QA, at: "2026-12-09T10:00:00Z" } } }, "LG-SIGNOFF", /before the COA was issued/);
  expectFail({ ...e, signoffs: { ...e.signoffs, QA: { ...e.signoffs.QA, at: "2026-12-20T10:00:00Z" } } }, "LG-SIGNOFF", /in the future/);
});

test("blocked checks fail closed when prerequisites are missing", () => {
  const ids = failing({ issueKey: "LOT-1", lot: null, coaDocs: [], labelDocs: [], signoffs: {} });
  assert.deepEqual(ids, ["LG-LOT", "LG-DATES", "LG-COA", "LG-COA-MATCH", "LG-POTENCY", "LG-MICRO", "LG-METALS", "LG-LABEL", "LG-SIGNOFF"]);
});
