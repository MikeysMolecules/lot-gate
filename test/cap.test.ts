import { test } from "node:test";
import assert from "node:assert/strict";
import { takeRunSlot, projectOf, DEFAULT_HOURLY_CAP } from "../src/engine/cap.ts";
import { mockKvs } from "./helpers.ts";

const H = new Date("2026-12-17T14:10:00Z");
test("hourly cap counts runs per project and resets next hour", async () => {
  assert.equal(projectOf("lot-12"), "LOT");
  const { store } = mockKvs({ "config:LOT": { hourlyRunCap: 2 } });
  assert.ok((await takeRunSlot(store, "LOT", H)).ok);
  assert.ok((await takeRunSlot(store, "LOT", H)).ok);
  const r = await takeRunSlot(store, "LOT", H);
  assert.equal(r.ok, false); assert.equal(!r.ok && r.error.code, "HOURLY_CAP_EXCEEDED");
  assert.ok((await takeRunSlot(store, "LOT", new Date("2026-12-17T15:00:00Z"))).ok);
  assert.equal(DEFAULT_HOURLY_CAP, 20);
});
test("cap fails closed on store errors and bad projects", async () => {
  assert.equal(((await takeRunSlot(mockKvs({}, { fail: true }).store, "LOT", H)) as any).error.code, "CAP_STORE_UNAVAILABLE");
  assert.equal(((await takeRunSlot(mockKvs().store, null, H)) as any).error.code, "BAD_PROJECT");
});
