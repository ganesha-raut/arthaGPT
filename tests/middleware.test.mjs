import { test } from "node:test";
import assert from "node:assert/strict";
import { toolMiddleware } from "../src/os/middleware.ts";
test("edits require recent observations of the right file", () => {
  const m = toolMiddleware(),
    a = { path: "app.json" };
  assert.throws(() => m.before("patch", a), /Inspect/);
  m.after(m.before("lines", a), ["1 {}"]);
  assert.throws(() => m.before("patch", { path: "other" }), /Inspect/);
  const r = m.after(m.before("patch", a), { line: 1, verified: true });
  assert.match(r.summary, /Verified on disk/);
  assert.throws(() => m.before("patch", a), /Inspect/);
});
test("failed calls must change or follow a change to the workspace", () => {
  const m = toolMiddleware(),
    a = { path: "unknown" };
  assert.equal(m.after(m.before("lines", a), { error: "not found" }).ok, false);
  assert.throws(() => m.before("lines", a), /Already failed/);
  m.after(m.before("create", a), { verified: true });
  assert.doesNotThrow(() => m.before("lines", a));
});
