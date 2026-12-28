import test from "node:test";
import assert from "node:assert/strict";
import {
  publicAddress,
  publicUrl,
  research,
} from "../netlify/functions/web-search.mjs";
import { normalizeLink } from "../src/os/research.ts";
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
test("remove stray copy characters and preserve encoded URL paths", () => {
  const expected = "https://react.dev/blog/2024/12/05/react-19";
  for (const suffix of ["�", "%EF%BF%BD", "\u200b"]) {
    assert.equal(normalizeLink(expected + suffix), expected);
    assert.equal(publicUrl(expected + suffix).href, expected);
  }
  assert.equal(
    normalizeLink("https://example.org/a%20b?q=x"),
    "https://example.org/a%20b?q=x",
  );
});
test("page reading exposes headings and supports reading beyond the opening", async () => {
  const body =
    "<title>News</title><main><h1>Release</h1><p>" +
    "intro ".repeat(600) +
    "</p><h2>Late detail</h2><p>This is evidence that only appears later.</p><script>hidden text</script></main>";
  const fetchPage = async () => ({ ...page, body });
  const first = (await research({ urls: [page.url] }, fetchPage)).sources[0];
  assert.ok(first.headings.includes("Late detail"));
  assert.ok(first.nextOffset > 0);
  const second = (
    await research({ urls: [page.url], offset: first.nextOffset }, fetchPage)
  ).sources[0];
  assert.match(second.text, /evidence that only appears later/);
  assert.doesNotMatch(second.text, /hidden text/);
});
test("one unreadable link does not discard another reachable page", async () => {
  const response = await research(
    { urls: ["http://invalid.example", page.url] },
    async () => page,
  );
  assert.equal(response.sources.length, 1);
  assert.equal(response.failures.length, 1);
});

test("browser observations retain genuine pages and reject private URLs, duplicate pages and generated answers", async () => {
  const { browserPages } = await import("../netlify/functions/web-search.mjs");
  const open = url => ({name:"browser.open",output:"L0: \nL1: URL: "+url+"\nL2: This is a published source about regional handloom fabrics and independent designers."});
  const pages = browserPages([
    {name:"browser.search",search_results:{results:[{title:"Handloom",url:page.url}]}},
    open("https://127.0.0.1/"),open(page.url),open(page.url),
    {name:"answer",output:"L1: URL: https://example.com/\nL2: generated answer"}
  ],"handloom");
  assert.equal(pages.length,1);
  assert.equal(pages[0].title,"Handloom");
  assert.match(pages[0].text,/regional handloom/);
});

test("search failures provide feedback to the next model step", async () => {
  const result = await research({query:"unknown subject"},async()=>{throw Error("Offline")});
  assert.deepEqual(result.sources,[]);
  assert.match(result.failures[0].reason,/No usable search links/);
});

test("extract the destination from a Markdown link in tool arguments",()=>{
  assert.equal(normalizeLink("[Article](https://example.org/article)"),"https://example.org/article");
});

test("a slow browser search yields to readable fallback results", async t => {
  let aborted = false;
  t.mock.method(globalThis, "fetch", (_, {signal}) => new Promise((_, reject) => {
    signal.addEventListener("abort", () => {
      aborted = true;
      reject(signal.reason);
    }, {once:true});
  }));
  const result = await research({query:"release"}, async url => {
    if (url === page.url) return page;
    if (url.includes("wikipedia")) return {body:'{"query":{"search":[]}}'};
    return {body:'<a class="result__a" href="'+page.url+'">Release</a>'};
  }, "mock");
  assert.equal(result.sources[0]?.url,page.url);
  assert.ok(aborted);
});
