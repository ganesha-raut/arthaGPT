import test from "node:test";
import assert from "node:assert/strict";
import { projectPrompt } from "../src/os/projectPrompt.ts";
import { publicPlan, requestPlan } from "../src/os/plan.ts";
import { tools } from "../netlify/functions/agent-tools.mjs";

test("runtime-specific source without automated interaction checks", () => {
  assert.match(projectPrompt(true), /React 18/);
  assert.match(projectPrompt(false), /vanilla HTML/);
  assert.match(projectPrompt(true), /Do not generate test scripts/);
  assert.equal(
    tools.some((t) => t.function.name === "test_app"),
    false,
  );
});
const reply = (content) => ({
  choices: [{ message: { content, reasoning_content: "private" } }],
});
test("plan only accepts short public JSON", () => {
  for (const s of [
    undefined,
    "private",
    JSON.stringify({ plan: "<think>abc</think>" }),
    JSON.stringify({ plan: "a".repeat(281) }),
  ])
    assert.equal(publicPlan(reply(s)), "");
});
test("plan requests a bounded response and redacts secrets", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async (path, init) => {
    const body = JSON.parse(init.body);
    assert.equal(body.plan, true);
    assert.equal(body.stream, false);
    assert.ok(!body.messages[1].content.includes("sk-testkey"));
    return Response.json(
      reply(JSON.stringify({ plan: "Create a calculator." })),
    );
  });
  assert.equal(
    await requestPlan(
      "model",
      "calculator sk-testkey",
      new AbortController().signal,
    ),
    "Create a calculator.",
  );
  assert.equal(fetch.mock.callCount(), 1);
});
