import Resolver from "@forge/resolver";
import api, { route } from "@forge/api";
import { kvs } from "@forge/kvs";
import type { KvsLike } from "./engine/cap";
import type { JiraApi } from "./jira";
import { checkAndLog, validateTransition, signOff, saveLot, loadSampleLot, getState, runCheckLotAction, runGetAuditAction, type Deps } from "./run";
import { summaryLine } from "./engine/gate";

const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };

export const jiraApi: JiraApi = {
  async attachments(key) {
    const r = await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=attachment`, { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error("issue read " + r.status);
    const j: any = await r.json();
    return (j?.fields?.attachment ?? []).map((a: any) => ({ id: String(a.id), filename: String(a.filename ?? ""), size: Number(a.size ?? 0) }));
  },
  async attachmentText(id) {
    const r = await api.asApp().requestJira(route`/rest/api/3/attachment/content/${id}`);
    return r.ok ? await r.text() : null;
  },
  async getProp(key, prop) {
    const r = await api.asApp().requestJira(route`/rest/api/3/issue/${key}/properties/${prop}`, { headers: { Accept: "application/json" } });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error("property read " + r.status);
    const j: any = await r.json();
    return j?.value ?? null;
  },
  async setProp(key, prop, value) {
    const r = await api.asApp().requestJira(route`/rest/api/3/issue/${key}/properties/${prop}`, { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify(value) });
    return r.ok;
  },
  async comment(key, adf) {
    const r = await api.asApp().requestJira(route`/rest/api/3/issue/${key}/comment`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ body: adf }) });
    return r.ok;
  },
};

const deps = (): Deps => ({ store: kvs as unknown as KvsLike, jira: jiraApi });
const keyOf = (req: any) => req?.context?.extension?.issue?.key;
const actorOf = (req: any) => (typeof req?.context?.accountId === "string" ? req.context.accountId : null);

const resolver = new Resolver();
resolver.define("getState", async (req: any) => getState(deps(), keyOf(req)));
resolver.define("runCheck", async (req: any) => {
  const r = await checkAndLog(deps(), keyOf(req), "panel", actorOf(req));
  return r.ok ? { message: summaryLine(r.report) } : { error: r.error.message };
});
resolver.define("saveLot", async (req: any) => { const r = await saveLot(deps(), keyOf(req), req?.payload, actorOf(req)); return r.ok ? r : { error: r.error.message }; });
resolver.define("loadSampleLot", async (req: any) => { const r = await loadSampleLot(deps(), keyOf(req), actorOf(req)); return r.ok ? r : { error: r.error.message }; });
resolver.define("signOff", async (req: any) => { const r = await signOff(deps(), keyOf(req), req?.payload?.role, actorOf(req)); return r.ok ? r : { error: r.error.message }; });
export const handler = resolver.getDefinitions();

const checkIssueBrowseAsUser = (key: string) =>
  api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=key`, { headers: { Accept: "application/json" } });

// Rovo action: check lot release. Verifies caller browse access asUser before reading evidence or logging.
export async function checkLotAction(payload: any, context?: any) {
  const actor = typeof context?.accountId === "string" ? context.accountId : typeof payload?.context?.accountId === "string" ? payload.context.accountId : null;
  return runCheckLotAction(deps(), payload?.issueKey, actor, checkIssueBrowseAsUser);
}

// Rovo action: read the audit trail. Verifies caller browse access asUser before returning audit entries.
export async function getAuditAction(payload: any, context?: any) {
  const actor = typeof context?.accountId === "string" ? context.accountId : typeof payload?.context?.accountId === "string" ? payload.context.accountId : null;
  return runGetAuditAction(deps(), payload?.issueKey, actor, checkIssueBrowseAsUser);
}

// Jira workflow validator: add it to the transition into Released. It blocks the move unless the lot passes.
export async function validateRelease(event: any) {
  return validateTransition(deps(), event?.issue?.key);
}
