import { sha256 } from "./engine/util";
import type { KvsLike } from "./engine/cap";
import type { Doc, Evidence, Fail, LotFields, Signoff } from "./engine/types";

export const PROPS = { lot: "lot-gate-lot", signoffs: "lot-gate-signoffs", last: "lot-gate-last-run" };
export const lotKvsKey = (issueKey: string) => "lot:" + issueKey;
export const signoffsKvsKey = (issueKey: string) => "signoffs:" + issueKey;
export const ROLES = ["QA", "PRODUCTION"];
export const MAX_ATTACHMENT_BYTES = 256 * 1024;

export interface Attachment { id: string; filename: string; size: number; }
export interface JiraApi {
  attachments(issueKey: string): Promise<Attachment[]>;
  attachmentText(id: string): Promise<string | null>;
  getProp(issueKey: string, prop: string): Promise<unknown>;
  setProp(issueKey: string, prop: string, value: unknown): Promise<boolean>;
  comment(issueKey: string, adf: unknown): Promise<boolean>;
}

export const isCoaFile = (n: string) => /coa/i.test(n) && /\.json$/i.test(n);
export const isLabelFile = (n: string) => /label/i.test(n) && /\.json$/i.test(n) && !isCoaFile(n);

async function readDoc(j: JiraApi, a: Attachment): Promise<Doc> {
  if (a.size > MAX_ATTACHMENT_BYTES) return { fileName: a.filename, hash: "", data: null, parseError: "file is larger than 256 KB" };
  const text = await j.attachmentText(a.id);
  if (text === null) return { fileName: a.filename, hash: "", data: null, parseError: "the attachment could not be downloaded" };
  try { return { fileName: a.filename, hash: sha256(text), data: JSON.parse(text) }; }
  catch (e) { return { fileName: a.filename, hash: sha256(text), data: null, parseError: String((e as Error).message).slice(0, 120) }; }
}

export function asLotFields(v: unknown): LotFields | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (![o.lotNumber, o.productCode, o.mfgDate, o.expiryDate].every(x => typeof x === "string")) return null;
  return { lotNumber: (o.lotNumber as string).trim().toUpperCase(), productCode: (o.productCode as string).trim().toUpperCase(), mfgDate: (o.mfgDate as string).trim(), expiryDate: (o.expiryDate as string).trim() };
}

export function asSignoffs(v: unknown): Record<string, Signoff> {
  const out: Record<string, Signoff> = {};
  if (!v || typeof v !== "object") return out;
  for (const [role, s] of Object.entries(v as Record<string, unknown>)) {
    const o = s && typeof s === "object" ? s as Record<string, unknown> : null;
    if (ROLES.includes(role) && o && typeof o.accountId === "string" && typeof o.at === "string" && typeof o.coaHash === "string") out[role] = { accountId: o.accountId, at: o.at, coaHash: o.coaHash };
  }
  return out;
}

// LG-01: Lot records and sign-offs live in app-writable Forge KVS only, never editable Jira issue properties.
export async function loadEvidence(j: JiraApi, store: KvsLike, issueKey: string): Promise<Evidence> {
  const atts = await j.attachments(issueKey);
  const [coaDocs, labelDocs, lot, sig] = await Promise.all([
    Promise.all(atts.filter(a => isCoaFile(a.filename)).slice(0, 5).map(a => readDoc(j, a))),
    Promise.all(atts.filter(a => isLabelFile(a.filename)).slice(0, 5).map(a => readDoc(j, a))),
    store.get(lotKvsKey(issueKey)),
    store.get(signoffsKvsKey(issueKey)),
  ]);
  return { issueKey, lot: asLotFields(lot), coaDocs, labelDocs, signoffs: asSignoffs(sig) };
}

const fail = (code: string, message: string): Fail => ({ ok: false, error: { code, message } });

export function validateLotFields(input: unknown): { ok: true; lot: LotFields } | Fail {
  const o = input && typeof input === "object" ? input as Record<string, unknown> : {};
  for (const k of ["lotNumber", "productCode", "mfgDate", "expiryDate"]) {
    const v = o[k];
    if (typeof v !== "string" || !v.trim() || v.length > 40) return fail("BAD_LOT_FIELDS", k + " is required (up to 40 characters).");
  }
  return { ok: true, lot: asLotFields(o)! };
}

// A sign off binds the signer to the exact COA attached right now, so a swapped COA makes it stale.
export function buildSignoff(e: Evidence, role: unknown, accountId: string, now: Date): { ok: true; role: string; coaFile: string; signoffs: Record<string, Signoff> } | Fail {
  const r = typeof role === "string" ? role.trim().toUpperCase() : "";
  if (!ROLES.includes(r)) return fail("BAD_ROLE", "Role must be QA or PRODUCTION.");
  if (e.coaDocs.length !== 1 || e.coaDocs[0].parseError) return fail("NO_COA", "Attach exactly one readable COA before signing, so the sign off covers a specific COA.");
  const other = Object.entries(e.signoffs).find(([k, s]) => k !== r && s.accountId === accountId);
  if (other) return fail("SAME_SIGNER", "You already signed as " + other[0] + ". QA and production sign offs must come from two different people.");
  return { ok: true, role: r, coaFile: e.coaDocs[0].fileName, signoffs: { ...e.signoffs, [r]: { accountId, at: now.toISOString(), coaHash: e.coaDocs[0].hash } } };
}
