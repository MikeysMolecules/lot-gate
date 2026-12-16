import type { CheckResult, Doc, Evidence, Kind, ProductSpec } from "./types";
import { addMonths, DAY, fmt, normKey, normUnit, parseDate, parseInstant, parseResult } from "./util";

export const LOT_RE = /^[A-Z0-9][A-Z0-9-]{3,23}$/;
export const DEFAULT_ROLES = ["QA", "PRODUCTION"];
const CLOCK_SKEW_MS = 5 * 60 * 1000;

export interface Coa { fileName: string; hash: string; lab: string; coaNumber: string; productCode: string; lotNumber: string; issuedAt: Date; results: Map<string, { value: unknown; unit: string }>; sample: boolean; }
export interface Label { fileName: string; hash: string; productCode: string; lotNumber: string; expiryDate: string; claims: Map<string, { amount: number; unit: string }>; }
export interface Ctx { e: Evidence; now: Date; spec: ProductSpec | null; coa: Coa | null; coaErrors: string[]; label: Label | null; labelErrors: string[]; }

const str = (v: unknown) => typeof v === "string" && v.trim() ? v.trim() : null;
const res = (id: string, title: string, fails: string[], notes: string[] = []): CheckResult =>
  fails.length ? { id, title, status: "FAIL", details: fails } : { id, title, status: "PASS", details: notes };

function one(docs: Doc[], what: string, hint: string): { doc: Doc | null; errors: string[] } {
  if (docs.length === 0) return { doc: null, errors: ["No " + what + " attached. " + hint] };
  if (docs.length > 1) return { doc: null, errors: [docs.length + " " + what + " files attached (" + docs.map(d => d.fileName).join(", ") + "). Keep exactly one so the gate knows which one applies."] };
  const d = docs[0];
  if (d.parseError) return { doc: null, errors: [what + " " + d.fileName + " could not be read: " + d.parseError] };
  if (!d.data || typeof d.data !== "object" || Array.isArray(d.data)) return { doc: null, errors: [what + " " + d.fileName + " must be a JSON object."] };
  return { doc: d, errors: [] };
}

export function parseCoa(docs: Doc[]): { coa: Coa | null; errors: string[] } {
  const { doc, errors } = one(docs, "COA", "Attach the lab Certificate of Analysis as a .json file with coa in its name.");
  if (!doc) return { coa: null, errors };
  const o = doc.data as Record<string, unknown>;
  const errs: string[] = [];
  const lotNumber = str(o.lotNumber), productCode = str(o.productCode), issuedAt = parseDate(o.issuedAt);
  if (!lotNumber) errs.push("COA is missing lotNumber.");
  if (!productCode) errs.push("COA is missing productCode.");
  if (!issuedAt) errs.push("COA issuedAt must be a real date in YYYY-MM-DD form.");
  const results = new Map<string, { value: unknown; unit: string }>();
  if (!Array.isArray(o.results) || o.results.length === 0) errs.push("COA has no results.");
  else (o.results as unknown[]).forEach((r, i) => {
    const row = r && typeof r === "object" ? r as Record<string, unknown> : {};
    const a = normKey(row.analyte);
    if (!a) errs.push("COA result " + (i + 1) + " has no analyte name.");
    else if (results.has(a)) errs.push("COA lists " + a + " twice, so the result is ambiguous.");
    else results.set(a, { value: row.value, unit: normUnit(row.unit) });
  });
  if (errs.length) return { coa: null, errors: errs };
  return { coa: { fileName: doc.fileName, hash: doc.hash, lab: str(o.lab) ?? "unknown lab", coaNumber: str(o.coaNumber) ?? "", productCode: productCode!.toUpperCase(), lotNumber: lotNumber!.toUpperCase(), issuedAt: issuedAt!, results, sample: o.sample === true }, errors: [] };
}

export function parseLabel(docs: Doc[]): { label: Label | null; errors: string[] } {
  const { doc, errors } = one(docs, "label", "Attach the approved label proof as a .json file with label in its name.");
  if (!doc) return { label: null, errors };
  const o = doc.data as Record<string, unknown>;
  const errs: string[] = [];
  const productCode = str(o.productCode), lotNumber = str(o.lotNumber), expiryDate = str(o.expiryDate);
  if (!productCode) errs.push("Label is missing productCode.");
  if (!lotNumber) errs.push("Label is missing the printed lotNumber.");
  if (!expiryDate) errs.push("Label is missing the printed expiryDate.");
  const claims = new Map<string, { amount: number; unit: string }>();
  if (!Array.isArray(o.claims) || o.claims.length === 0) errs.push("Label has no claims.");
  else (o.claims as unknown[]).forEach((c, i) => {
    const row = c && typeof c === "object" ? c as Record<string, unknown> : {};
    const a = normKey(row.analyte);
    if (!a || typeof row.amount !== "number" || !(row.amount > 0)) errs.push("Label claim " + (i + 1) + " needs an analyte and a positive amount.");
    else if (claims.has(a)) errs.push("Label claims " + a + " twice.");
    else claims.set(a, { amount: row.amount, unit: normUnit(row.unit) });
  });
  if (errs.length) return { label: null, errors: errs };
  return { label: { fileName: doc.fileName, hash: doc.hash, productCode: productCode!.toUpperCase(), lotNumber: lotNumber!.toUpperCase(), expiryDate: expiryDate!, claims }, errors: [] };
}

export function buildCtx(e: Evidence, now: Date, specs: Record<string, ProductSpec>): Ctx {
  const { coa, errors: coaErrors } = parseCoa(e.coaDocs);
  const { label, errors: labelErrors } = parseLabel(e.labelDocs);
  const spec = e.lot ? specs[e.lot.productCode] ?? null : null;
  return { e, now, spec, coa, coaErrors, label, labelErrors };
}

export function checkLot(c: Ctx): CheckResult {
  const id = "LG-LOT", t = "Lot record is complete";
  const l = c.e.lot;
  if (!l) return res(id, t, ["No lot record saved on this issue. Fill in lot number, product code, manufacture date and expiry in the Lot Gate panel."]);
  const f: string[] = [];
  if (!LOT_RE.test(l.lotNumber)) f.push("Lot number " + JSON.stringify(l.lotNumber) + " is not a valid lot code (4 to 24 letters, digits or hyphens).");
  if (!c.spec) f.push("No release spec on file for product code " + JSON.stringify(l.productCode) + ".");
  return res(id, t, f, ["Lot " + l.lotNumber + ", product " + l.productCode]);
}

export function checkDates(c: Ctx): CheckResult {
  const id = "LG-DATES", t = "Manufacture and expiry dates are valid";
  const l = c.e.lot;
  if (!l) return res(id, t, ["Blocked: no lot record."]);
  const f: string[] = [];
  const mfg = parseDate(l.mfgDate), exp = parseDate(l.expiryDate);
  if (!mfg) f.push("Manufacture date " + JSON.stringify(l.mfgDate) + " is not a real YYYY-MM-DD date.");
  else if (mfg.getTime() > c.now.getTime()) f.push("Manufacture date " + l.mfgDate + " is in the future.");
  if (!exp) f.push("Expiry date " + JSON.stringify(l.expiryDate) + " is not a real YYYY-MM-DD date.");
  if (mfg && exp) {
    if (exp.getTime() <= mfg.getTime()) f.push("Expiry " + l.expiryDate + " is not after manufacture " + l.mfgDate + ".");
    else if (c.spec && exp.getTime() > addMonths(mfg, c.spec.maxShelfMonths).getTime()) f.push("Expiry gives more than " + c.spec.maxShelfMonths + " months of shelf life, longer than the stability data in the spec supports.");
  }
  if (exp && c.spec) {
    const left = Math.floor((exp.getTime() - c.now.getTime()) / DAY);
    if (left < c.spec.minRemainingShelfDays) f.push("Only " + left + " days of shelf life remain; the spec needs at least " + c.spec.minRemainingShelfDays + " at release.");
  }
  return res(id, t, f, ["Made " + l.mfgDate + ", expires " + l.expiryDate]);
}

export function checkCoa(c: Ctx): CheckResult {
  const notes = c.coa ? ["COA " + c.coa.fileName + " from " + c.coa.lab + (c.coa.coaNumber ? ", number " + c.coa.coaNumber : "")] : [];
  return res("LG-COA", "Certificate of Analysis attached and readable", c.coaErrors, notes);
}

export function checkCoaMatch(c: Ctx): CheckResult {
  const id = "LG-COA-MATCH", t = "COA belongs to this lot";
  const l = c.e.lot, coa = c.coa;
  if (!l || !coa) return res(id, t, ["Blocked: needs both a lot record and a readable COA."]);
  const f: string[] = [];
  if (coa.lotNumber !== l.lotNumber) f.push("COA is for lot " + coa.lotNumber + ", but this issue is lot " + l.lotNumber + ".");
  if (coa.productCode !== l.productCode) f.push("COA is for product " + coa.productCode + ", but this lot is " + l.productCode + ".");
  if (coa.issuedAt.getTime() > c.now.getTime()) f.push("COA is dated in the future.");
  const mfg = parseDate(l.mfgDate);
  if (mfg && coa.issuedAt.getTime() < mfg.getTime()) f.push("COA is dated before the lot was made, so it cannot cover this lot.");
  return res(id, t, f, ["COA lot and product match"]);
}

const KIND_META: Record<Kind, [string, string]> = {
  potency: ["LG-POTENCY", "Potency within spec"],
  micro: ["LG-MICRO", "Microbials within limits"],
  metal: ["LG-METALS", "Heavy metals within limits"],
};

export function checkAnalytes(c: Ctx, kind: Kind): CheckResult {
  const [id, t] = KIND_META[kind];
  if (!c.spec) return res(id, t, ["Blocked: no release spec for this product."]);
  if (!c.coa) return res(id, t, ["Blocked: no readable COA."]);
  const f: string[] = [], notes: string[] = [];
  for (const a of c.spec.analytes.filter(x => x.kind === kind)) {
    const r = c.coa.results.get(a.id);
    if (!r) { f.push(a.name + " is missing from the COA."); continue; }
    const p = parseResult(r.value);
    if (a.mustBeAbsent) {
      if (p.kind === "absent") notes.push(a.name + " negative");
      else f.push(a.name + " must be negative; the COA says " + JSON.stringify(r.value) + ".");
      continue;
    }
    if (a.unit && r.unit !== normUnit(a.unit)) { f.push(a.name + " is reported in " + (r.unit || "no unit") + ", but the spec uses " + a.unit + "."); continue; }
    if (kind === "potency") {
      const min = a.claim! * a.minPct! / 100, max = a.claim! * a.maxPct! / 100;
      if (p.kind !== "num" || p.lessThan) { f.push(a.name + " result " + JSON.stringify(r.value) + " is not a measured amount, so potency cannot be confirmed."); continue; }
      if (p.value < min) f.push(a.name + " is " + fmt(p.value) + " " + a.unit + ", below the spec minimum of " + fmt(min) + ".");
      else if (p.value > max) f.push(a.name + " is " + fmt(p.value) + " " + a.unit + ", above the spec maximum of " + fmt(max) + ".");
      else notes.push(a.name + " " + fmt(p.value) + " (spec " + fmt(min) + " to " + fmt(max) + ")");
      continue;
    }
    if (p.kind === "absent") { notes.push(a.name + " not detected"); continue; }
    if (p.kind !== "num") { f.push(a.name + " result " + JSON.stringify(r.value) + " cannot be read as a number."); continue; }
    if (p.value > a.max!) f.push(a.name + " is " + (p.lessThan ? "below " : "") + fmt(p.value) + " " + a.unit + ", over the limit of " + fmt(a.max!) + ".");
    else notes.push(a.name + " " + (p.lessThan ? "<" : "") + fmt(p.value) + " (limit " + fmt(a.max!) + ")");
  }
  return res(id, t, f, notes);
}

export function checkLabel(c: Ctx): CheckResult {
  const id = "LG-LABEL", t = "Label claims match the formula and the COA";
  if (!c.label) return res(id, t, c.labelErrors);
  const lb = c.label, l = c.e.lot, f: string[] = [];
  if (l) {
    if (lb.productCode !== l.productCode) f.push("Label is for product " + lb.productCode + ", but this lot is " + l.productCode + ".");
    if (lb.lotNumber !== l.lotNumber) f.push("Label prints lot " + lb.lotNumber + ", but this lot is " + l.lotNumber + ".");
    if (lb.expiryDate !== l.expiryDate) f.push("Label prints expiry " + lb.expiryDate + ", but the lot record says " + l.expiryDate + ".");
  } else f.push("Blocked: no lot record to compare the printed lot and expiry against.");
  if (!c.spec) return res(id, t, [...f, "Blocked: no release spec for this product."]);
  const claimed = c.spec.analytes.filter(a => a.kind === "potency" && a.claim !== undefined);
  for (const a of claimed) {
    const lc = lb.claims.get(a.id);
    if (!lc) { f.push("Label is missing the " + a.name + " claim from the formula."); continue; }
    if (a.unit && lc.unit !== normUnit(a.unit)) { f.push("Label states " + a.name + " in " + (lc.unit || "no unit") + ", but the formula uses " + a.unit + "."); continue; }
    if (lc.amount !== a.claim) f.push("Label claims " + fmt(lc.amount) + " " + a.unit + " of " + a.name + ", but the formula is " + fmt(a.claim!) + ".");
    const r = c.coa?.results.get(a.id), p = r ? parseResult(r.value) : null;
    const floor = lc.amount * c.spec.labelFloorPct / 100;
    if (p && p.kind === "num" && !p.lessThan && r!.unit === lc.unit && p.value < floor) f.push("COA shows " + fmt(p.value) + " " + a.unit + " of " + a.name + ", below the " + fmt(lc.amount) + " on the label.");
  }
  for (const k of lb.claims.keys()) if (!claimed.some(a => a.id === k)) f.push("Label claims " + k + ", which is not in the formula.");
  return res(id, t, f, ["Label " + lb.fileName + " matches"]);
}

export function checkSignoffs(c: Ctx): CheckResult {
  const id = "LG-SIGNOFF", t = "Required sign offs recorded";
  const roles = c.spec?.requiredSignoffs ?? DEFAULT_ROLES, f: string[] = [], notes: string[] = [];
  const who = new Map<string, string>();
  for (const role of roles) {
    const s = c.e.signoffs[role];
    if (!s) { f.push("No " + role + " sign off recorded."); continue; }
    const at = parseInstant(s.at);
    if (!at) { f.push(role + " sign off has no valid time."); continue; }
    if (at.getTime() > c.now.getTime() + CLOCK_SKEW_MS) f.push(role + " sign off is dated in the future.");
    if (c.coa && at.getTime() < c.coa.issuedAt.getTime()) f.push(role + " signed before the COA was issued.");
    if (c.coa && s.coaHash !== c.coa.hash) f.push(role + " signed a different COA version than the one attached. Sign again.");
    const prior = who.get(s.accountId);
    if (prior) f.push(prior + " and " + role + " were signed by the same person; release needs two different people.");
    who.set(s.accountId, role);
    notes.push(role + " signed " + s.at);
  }
  return res(id, t, f, notes);
}

export function runChecks(c: Ctx): CheckResult[] {
  return [checkLot(c), checkDates(c), checkCoa(c), checkCoaMatch(c), checkAnalytes(c, "potency"), checkAnalytes(c, "micro"), checkAnalytes(c, "metal"), checkLabel(c), checkSignoffs(c)];
}
