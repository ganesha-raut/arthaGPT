import test from "node:test";
import assert from "node:assert/strict";
import {
  publicAddress,
  publicUrl,
  extract,
  research,
} from "../netlify/functions/web-search.mjs";
import { mode, supported, investigate } from "../src/os/research.ts";
const page = {
  url: "https://example.org/article",
  type: "text/html",
  body: "<title>News</title><nav>Menu</nav><main>Release date is 1 June 2025. This public announcement is an example.<script>secret</script></main>",
};
test("private and unsafe addresses are excluded", () => {
  for (const name of [
    "file:///abc",
    "http://example.org",
    "https://user@example.org",
    "https://localhost/",
    "https://127.0.0.1",
    "https://example.org/?token=123",
  ])
    assert.throws(() => publicUrl(name));
  for (const address of [
    "127.0.0.1",
    "169.254.169.254",
    "10.1.2.3",
    "192.168.0.1",
    "::1",
    "100.64.0.1",
  ])
    assert.equal(publicAddress(address), false);
});
test("select web and protect local work", () => {
  for (const query of [
    "आजचे हवामान",
    "aaj kay news ahe",
    "https://example.org",
    "latest release",
  ])
    assert.ok(mode(query, false).run);
  for (const query of [
    "search file notes.txt",
    "web search password abc",
    "my folder",
    "offline only latest news",
  ])
    assert.ok(!mode(query, false).run);
});
test("no scripts, menus or invented quotes", () => {
  const src = extract(page, "release");
  assert.doesNotMatch(src.text, /secret|Menu/);
  const row = {
    source: 1,
    quote: "Release date is 1 June 2025",
    claim: "June release",
  };
  assert.equal(
    supported(
      [
        row,
        { ...row, source: 2 },
        { ...row, quote: "Release date is 2 June 2025" },
      ],
      [src],
    ).length,
    1,
  );
});
test("fetch actual pages and discard inaccessible results", async () => {
  const result = await research({ query: "release" }, async (url) =>
    url.includes("search.brave.com")
      ? {
          body: '<div data-type="web"><a href="https://example.org/article">read</a></div>',
        }
      : page,
  );
  assert.equal(result.sources.length, 1);
  const none = await research({ urls: [page.url] }, async () => {
    throw Error();
  });
  assert.equal(none.sources.length, 0);
});
test("audit pass can reject the draft", async (t) => {
  let i = 0;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      i++ === 0
        ? { sources: [extract(page, "date")] }
        : {
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    claims: [
                      {
                        source: 1,
                        quote:
                          i === 2
                            ? "Release date is 1 June 2025"
                            : "invented evidence",
                        claim: "June release",
                      },
                    ],
                  }),
                },
              },
            ],
          },
    ),
  );
  const result = await investigate(
    "latest release",
    [page.url],
    "model",
    new AbortController().signal,
    async () => {},
  );
  assert.equal(i, 3);
  assert.equal(result.sources.length, 0);
  assert.doesNotMatch(result.answer, /June release/);
});
test("recognize public domains and reject unsupported numbers", () => {
  assert.equal(
    mode("example.com website vacha", false).urls[0],
    "https://example.com",
  );
  const src = extract(page, "release");
  assert.equal(
    supported(
      [
        {
          source: 1,
          quote: "Release date is 1 June 2025",
          claim: "Release in 2027",
        },
      ],
      [src],
    ).length,
    0,
  );
});
test("a failed search triggers a follow-up grounded in the original question", async (t) => {
  const requests = [];
  const source = extract(page, "release");
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const body = JSON.parse(opts.body);
    if (url.endsWith("web-search")) {
      requests.push(body.query);
      return Response.json({ sources: requests.length === 1 ? [] : [source] });
    }
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              claims: [
                {
                  source: 1,
                  claim: "June release",
                  quote: "Release date is 1 June 2025",
                },
              ],
            }),
          },
        },
      ],
    });
  });
  const result = await investigate(
    "latest release",
    [],
    "model",
    new AbortController().signal,
    async () => {},
  );
  assert.equal(requests.length, 2);
  assert.match(requests[1], /release.*official/);
  assert.equal(result.sources[0].url, page.url);
});
test("a failed direct read skips the model and reports the failure", async (t) => {
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    requests++;
    return Response.json({
      sources: [],
      failures: [{ host: "example.org", reason: "HTTP 403" }],
    });
  });
  const result = await investigate(
    "Read https://example.org/",
    ["https://example.org/"],
    "model",
    new AbortController().signal,
    async () => {},
  );
  assert.equal(requests, 1);
  assert.ok(result.trace.includes("example.org · HTTP 403"));
  assert.ok(!result.trace.some((s) => s.includes("Cross-checking")));
});
test("a temporary direct read failure can recover without losing other links", async () => {
  let attempts = 0;
  const response = await research(
    { urls: ["http://invalid.example", page.url] },
    async () => {
      if (++attempts === 1) throw new DOMException("timeout", "TimeoutError");
      return page;
    },
  );
  assert.equal(attempts, 2);
  assert.equal(response.sources.length, 1);
  assert.equal(response.failures.length, 1);
});
