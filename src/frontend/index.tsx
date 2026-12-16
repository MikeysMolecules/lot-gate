import React, { useEffect, useState } from "react";
import ForgeReconciler, { Button, Heading, Inline, Label, Lozenge, SectionMessage, Stack, Strong, Text, Textfield } from "@forge/react";
import { invoke } from "@forge/bridge";

type Check = { id: string; title: string; status: "PASS" | "FAIL"; details: string[] };
type Report = { verdict: "RELEASE" | "HOLD"; lotNumber: string | null; finishedAt: string; prediction: { verdict: string; hash: string }; predictionHeld: boolean; checks: Check[]; proofHash: string; sample: boolean };
type Audit = { at: string; event: string; role?: string; verdict?: string; failed?: string[] };
type State = { last?: Report | null; lot?: Record<string, string> | null; signoffs?: Record<string, { at: string }>; audit?: Audit[]; error?: string };
const FIELDS: [string, string][] = [["lotNumber", "Lot number"], ["productCode", "Product code"], ["mfgDate", "Manufacture date (YYYY-MM-DD)"], ["expiryDate", "Expiry date (YYYY-MM-DD)"]];
const ROLE_LABEL: Record<string, string> = { QA: "QA", PRODUCTION: "Production" };

const App = () => {
  const [s, setS] = useState<State | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const load = async () => { const st = (await invoke("getState")) as unknown as State; setS(st); setForm(st?.lot ?? {}); };
  useEffect(() => { void load(); }, []);
  const act = async (name: string, payload?: Record<string, unknown>) => {
    setBusy(true); setMsg(null);
    try { const r = (await invoke(name, payload)) as unknown as { message?: string; error?: string }; setMsg(r?.error ?? r?.message ?? null); await load(); }
    catch (e) { setMsg("Lot Gate hit an error: " + String(e)); }
    finally { setBusy(false); }
  };
  if (!s) return <Text>Loading Lot Gate...</Text>;
  if (s.error) return <SectionMessage appearance="error"><Text>{s.error}</Text></SectionMessage>;
  const r = s.last;
  const signoffs = s.signoffs ?? {};
  return (
    <Stack space="space.200">
      {r ? (
        <Stack space="space.100">
          <Inline space="space.100"><Lozenge appearance={r.verdict === "RELEASE" ? "success" : "removed"} isBold>{r.verdict}</Lozenge><Text>Lot {r.lotNumber ?? "unknown"}, checked {r.finishedAt}</Text></Inline>
          <Text>Prediction locked before the checks: {r.prediction.verdict} ({r.predictionHeld ? "held" : "missed"}), hash {r.prediction.hash.slice(0, 12)}</Text>
          {r.checks.map(c => (
            <Stack key={c.id} space="space.050">
              <Inline space="space.100"><Lozenge appearance={c.status === "PASS" ? "success" : "removed"}>{c.status}</Lozenge><Text><Strong>{c.id}</Strong> {c.title}</Text></Inline>
              {c.status === "FAIL" ? c.details.map((d, i) => <Text key={i}>{d}</Text>) : null}
            </Stack>
          ))}
          <Text>Proof hash {r.proofHash.slice(0, 16)}</Text>
          {r.sample ? <SectionMessage appearance="warning"><Text>Sample data: demo spec and fictional lab results, not real test data.</Text></SectionMessage> : null}
        </Stack>
      ) : <Text>No release check yet. Save the lot record, attach the COA and label files, record both sign offs, then check the lot.</Text>}
      <Inline space="space.100"><Button appearance="primary" isDisabled={busy} onClick={() => act("runCheck")}>Check lot release</Button></Inline>
      {msg ? <SectionMessage><Text>{msg}</Text></SectionMessage> : null}
      <Heading size="small">Sign offs</Heading>
      {["QA", "PRODUCTION"].map(role => (
        <Inline key={role} space="space.100">
          <Text>{ROLE_LABEL[role]}: {signoffs[role] ? "signed " + signoffs[role].at : "not signed"}</Text>
          <Button isDisabled={busy} onClick={() => act("signOff", { role })}>{"Sign off as " + ROLE_LABEL[role]}</Button>
        </Inline>
      ))}
      <Heading size="small">Lot record</Heading>
      {FIELDS.map(([k, label]) => (
        <Stack key={k} space="space.050"><Label labelFor={k}>{label}</Label><Textfield id={k} value={form[k] ?? ""} onChange={(e: any) => setForm({ ...form, [k]: e.target.value })} /></Stack>
      ))}
      <Inline space="space.100">
        <Button isDisabled={busy} onClick={() => act("saveLot", form)}>Save lot record</Button>
        <Button isDisabled={busy} appearance="subtle" onClick={() => act("loadSampleLot")}>Load sample lot</Button>
      </Inline>
      <Heading size="small">Audit trail</Heading>
      {(s.audit ?? []).length ? (s.audit ?? []).map((a, i) => <Text key={i}>{a.at} {a.event}{a.role ? " " + a.role : ""}{a.verdict ? " " + a.verdict : ""}{a.failed?.length ? ", failed " + a.failed.join(", ") : ""}</Text>) : <Text>No entries yet.</Text>}
    </Stack>
  );
};
ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
