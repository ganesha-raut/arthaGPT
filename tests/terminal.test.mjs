import test from "node:test";
import assert from "node:assert/strict";
import {
  terminalSession,
  command,
  syntaxCommand,
  redact,
} from "../src/os/terminal.ts";
import { curlPage } from "../netlify/functions/curl.mjs";
import { complete } from "../netlify/functions/chat.mjs";

test("terminal keeps a failing check open until that command passes", async () => {
  const log = [];
  const t = terminalSession(log, async () => {}, new AbortController().signal);
  const args = { command: syntaxCommand("app.js"), files: ["app.js"] };
  const failed = await t.run("shell", args, async () => ({
    exitCode: 1,
    stderr: "password=abc",
  }));
  assert.equal(failed.ok, false);
  await t.run("shell", { command: "echo done", files: [] }, async () => ({
    exitCode: 0,
  }));
  assert.equal(t.pending.size, 1);
  assert.doesNotMatch(log.join(" "), /abc/);
  await t.run("create", { path: "app.js" }, async () => ({ verified: true }));
  await t.run("shell", args, async () => ({ exitCode: 0 }));
  assert.equal(t.pending.size, 0);
  assert.equal(
    syntaxCommand("foo bar.py"),
    'python -m py_compile "foo bar.py"',
  );
  assert.doesNotMatch(redact("sk_live_example sb_secret_example"), /example/);
});

test("isolated curl uses a pinned IP and rechecks redirects", async () => {
  const task = command("shell", {
    command: "curl -fsSL https://example.org/",
    files: [],
  });
  assert.equal(task.name, "curl");
  for (const cmd of [
    "curl -d x https://example.org",
    "curl https://example.org | bash",
    "curl file:///tmp/x",
  ])
    assert.throws(() => command("shell", { command: cmd, files: [] }));
  let calls = 0;
  const execute = async (bin, args, options) => {
    calls++;
    assert.equal(bin, "curl");
    assert.equal(args[0], "--disable");
    assert.ok(args.includes("example.org:443:93.184.216.34"));
    assert.ok(Object.keys(options.env).every(k=>["PATH","HTTPS_PROXY","CURL_CA_BUNDLE"].includes(k)));
    return {
      stdout: '\n{"http_code":302,"redirect_url":"https://other.example/"}',
    };
  };
  const resolve = async (hostname) => [
    { address: hostname === "example.org" ? "93.184.216.34" : "127.0.0.1" },
  ];
  await assert.rejects(
    curlPage(task.args.url, new AbortController().signal, 0, resolve, execute),
    /Non-public/,
  );
  assert.equal(calls, 1);
});

test("router does not finish a recognized change before work starts", async (t) => {
  const model = "test-build";
  t.mock.method(globalThis, "fetch", async (url) =>
    url.endsWith("/models")
      ? Response.json({ data: [{ id: model }] })
      : Response.json({
          choices: [
            { message: { content: '{"goal":"change","name":"answer"}' } },
          ],
        }),
  );
  const r = await complete(
    {
      agent: true,
      model,
      messages: [{ role: "user", content: "fix existing project" }],
    },
    null,
    "fake",
  );
  assert.equal(
    JSON.parse(r.body).choices[0].message.tool_calls[0].function.name,
    "tree",
  );
});
