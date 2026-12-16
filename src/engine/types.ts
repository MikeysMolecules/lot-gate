export type Status = "PASS" | "FAIL";
export type Verdict = "RELEASE" | "HOLD";
export type Kind = "potency" | "micro" | "metal";
export type Fail = { ok: false; error: { code: string; message: string } };

export interface AnalyteSpec {
  id: string; name: string; kind: Kind; unit?: string;
  claim?: number; minPct?: number; maxPct?: number; // potency: label claim and allowed range as % of claim
  max?: number; // micro and metals: upper limit
  mustBeAbsent?: boolean; // pathogens: negative only
}
export interface ProductSpec {
  code: string; name: string; sample: boolean; servingSize: string;
  analytes: AnalyteSpec[]; requiredSignoffs: string[];
  minRemainingShelfDays: number; maxShelfMonths: number;
  labelFloorPct: number; // the COA must show at least this % of each label claim
}
export interface LotFields { lotNumber: string; productCode: string; mfgDate: string; expiryDate: string; }
export interface Doc { fileName: string; hash: string; data: unknown; parseError?: string; }
export interface Signoff { accountId: string; at: string; coaHash: string; }
export interface Evidence { issueKey: string; lot: LotFields | null; coaDocs: Doc[]; labelDocs: Doc[]; signoffs: Record<string, Signoff>; }
export interface CheckResult { id: string; title: string; status: Status; details: string[]; }
export interface Prediction { verdict: Verdict; reasons: string[]; lockedAt: string; hash: string; }
export interface LotReport {
  issueKey: string; productCode: string | null; lotNumber: string | null;
  startedAt: string; finishedAt: string; prediction: Prediction; verdict: Verdict; predictionHeld: boolean;
  checks: CheckResult[]; evidence: { coa: string | null; label: string | null }; sample: boolean; proofHash: string;
}
