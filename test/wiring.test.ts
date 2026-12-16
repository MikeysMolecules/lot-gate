import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const manifest = readFileSync(new URL("../manifest.yml", import.meta.url), "utf8");
const index = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
test("manifest declares panel, workflow validator, Rovo agent and both actions", () => {
  for (const s of ["jira:issuePanel:", "jira:workflowValidator:", "rovo:agent:", "key: check-lot-release", "key: get-lot-audit", "storage:app"]) assert.ok(manifest.includes(s), s);
  assert.ok(!/Ship Gate|ship-gate/.test(manifest));
});
test("every manifest handler is exported from src/index.ts", () => {
  const handlers = [...manifest.matchAll(/handler: index\.(\w+)/g)].map(m => m[1]);
  assert.deepEqual(handlers.sort(), ["checkLotAction", "getAuditAction", "handler", "validateRelease"]);
  for (const h of handlers) assert.match(index, new RegExp("export (const|async function) " + h + "\\b"));
});
