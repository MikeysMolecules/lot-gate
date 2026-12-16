import type { AnalyteSpec, LotFields, ProductSpec } from "./types";

// SAMPLE specs for the demo. Limits are illustrative, not regulatory advice, and no real company or lab is named.
export const SAMPLE_NOTICE = "Sample data: demo spec and fictional lab results, not real test data.";

const MICRO_AND_METALS: AnalyteSpec[] = [
  { id: "total_aerobic_count", name: "Total aerobic count", kind: "micro", unit: "CFU/g", max: 10000 },
  { id: "yeast_mold", name: "Yeast and mold", kind: "micro", unit: "CFU/g", max: 1000 },
  { id: "e_coli", name: "E. coli (10 g)", kind: "micro", mustBeAbsent: true },
  { id: "salmonella", name: "Salmonella (25 g)", kind: "micro", mustBeAbsent: true },
  { id: "lead", name: "Lead", kind: "metal", unit: "mcg/serving", max: 0.5 },
  { id: "cadmium", name: "Cadmium", kind: "metal", unit: "mcg/serving", max: 4.1 },
  { id: "arsenic", name: "Arsenic (total)", kind: "metal", unit: "mcg/serving", max: 10 },
  { id: "mercury", name: "Mercury", kind: "metal", unit: "mcg/serving", max: 0.3 },
];

const base = { sample: true, servingSize: "1 chew", requiredSignoffs: ["QA", "PRODUCTION"], minRemainingShelfDays: 365, maxShelfMonths: 24, labelFloorPct: 100 };

export const SAMPLE_SPECS: Record<string, ProductSpec> = {
  "SAMPLE-MAG-CHEW": { ...base, code: "SAMPLE-MAG-CHEW", name: "Sample Magnesium + D3 Soft Chew", analytes: [
    { id: "magnesium", name: "Magnesium", kind: "potency", unit: "mg/serving", claim: 100, minPct: 90, maxPct: 125 },
    { id: "vitamin_d3", name: "Vitamin D3", kind: "potency", unit: "mcg/serving", claim: 25, minPct: 90, maxPct: 150 },
    ...MICRO_AND_METALS] },
  "SAMPLE-MELA-CHEW": { ...base, code: "SAMPLE-MELA-CHEW", name: "Sample Melatonin Soft Chew", analytes: [
    { id: "melatonin", name: "Melatonin", kind: "potency", unit: "mg/serving", claim: 3, minPct: 90, maxPct: 130 },
    ...MICRO_AND_METALS] },
};

export const SAMPLE_LOT_FIELDS: LotFields = { lotNumber: "SAMPLE-A1207", productCode: "SAMPLE-MAG-CHEW", mfgDate: "2026-12-01", expiryDate: "2028-11-30" };
