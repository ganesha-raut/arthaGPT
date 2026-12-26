import { lookup } from "node:dns/promises";
import { get } from "node:https";
import ipaddr from "ipaddr.js";
import { parse } from "parse5";

export function publicUrl(raw) {
  const url = new URL(
    typeof raw === "string"
      ? raw
          .replace(/[\u200b-\u200d\u2060\ufeff]/gu, "")
          .replace(/(?:\uFFFD|%EF%BF%BD)+$/giu, "")
      : raw,
  );
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) ||
    /\.(localhost|local|internal|lan|home|onion)$/i.test(url.hostname) ||
    url.href.length > 1800 ||
    /[?&](?:token|key|access_token|signature|password|auth|code|api_key)=/i.test(
      url.search,
    )
  )
    throw Error("Public HTTPS pages only");
  url.hash = "";
  return url;
}
export function publicAddress(address) {
  const addr = ipaddr.parse(address);
  return addr.kind() === "ipv4" && addr.range() === "unicast";
}
// Pin the connection to the checked address, preserving TLS hostname validation.
async function download(raw, signal, hops = 0) {
  const url = publicUrl(raw);
  if (hops > 4) throw Error("Redirect limit");
  const records = await lookup(url.hostname, { family: 4, all: true });
  if (!records.length || records.some((r) => !publicAddress(r.address)))
    throw Error("Non-public host");
  signal.throwIfAborted();
  const res = await new Promise((resolve, reject) => {
    const req = get(
      url,
      {
        signal,
        agent: false,
        family: 4,
        lookup: (_h, _o, cb) => cb(null, records[0].address, 4),
        headers: {
          "User-Agent": "ArthaReader/1.0 (+https://arthagpt.netlify.app)",
          Accept: "text/html,text/plain,application/json",
          "Accept-Encoding": "identity",
        },
      },
      resolve,
    );
    req.on("error", reject);
  });
  if (
    [301, 302, 303, 307, 308].includes(res.statusCode) &&
    res.headers.location
  ) {
    res.destroy();
    return download(new URL(res.headers.location, url), signal, hops + 1);
  }
  const type = res.headers["content-type"] || "";
  if (
    res.statusCode !== 200 ||
    !/^((text\/(html|plain))|application\/(json|xhtml\+xml))\b/i.test(type)
  ) {
    res.destroy();
    throw Error(
      res.statusCode === 429
        ? "Rate limited"
        : res.statusCode >= 500
          ? "Temporary server error"
          : res.statusCode !== 200
            ? "HTTP " + res.statusCode
            : "Unsupported page format",
    );
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of res) {
    if ((size += chunk.length) > 1800000) throw Error("Page too large");
    chunks.push(chunk);
  }
  return { url: url.href, body: Buffer.concat(chunks).toString("utf8"), type };
}
const attr = (n, key) => n.attrs?.find((a) => a.name === key)?.value;
function walk(n, visit, depth = 0) {
  if (
    depth > 100 ||
    [
      "script",
      "style",
      "noscript",
      "template",
      "svg",
      "iframe",
      "form",
      "nav",
      "footer",
    ].includes(n.tagName) ||
    attr(n, "hidden") !== undefined ||
    attr(n, "aria-hidden") === "true"
  )
    return;
  if (visit(n) === false) return;
  for (const c of n.childNodes || []) walk(c, visit, depth + 1);
}
function content(node) {
  const texts = [];
  walk(node, (n) => {
    if (n.nodeName === "#text") texts.push(n.value);
  });
  return texts.join(" ").replace(/\s+/g, " ").trim();
}
export function extract(page, query, offset = 0, direct = false) {
  const tree = parse(page.body);
  let title = "",
    main;
  walk(tree, (n) => {
    if (n.tagName === "title") title = content(n);
    if (n.tagName === "main" || (!main && n.tagName === "article")) main = n;
  });
  const text = page.type.includes("text/plain")
    ? page.body
    : content(main || tree);
  if (
    text.length < 45 ||
    /captcha|access denied|just a moment|verify you are human|attention required|sign in to continue/i.test(
      title + " " + text.slice(0, 160),
    )
  )
    throw Error("No accessible text");
  const terms = [
    ...new Set(query.toLowerCase().match(/[\p{L}\p{M}\d]{3,}/gu) || []),
  ].slice(0, 25);
  const headings = [];
  const sections = [];
  let section;
  walk(main || tree, (n) => {
    if (/^h[1-4]$/.test(n.tagName || "") && headings.length < 30) {
      const label = content(n).slice(0, 110);
      headings.push(label);
      section = { label, text: "" };
      sections.push(section);
    } else if (
      section &&
      ["p", "li"].includes(n.tagName) &&
      section.text.length < 450
    ) {
      section.text += (section.text ? " " : "") + content(n);
      return false;
    }
  });
  const chunks = text.match(/\S[\s\S]{0,519}(?:\s|$)|\S+/gu) || [];
  const nextOffset = Math.min(text.length, offset + 2400);
  const previews = sections
    .filter((s) => s.text.length > 55)
    .map((s, i) => ({
      s,
      i,
      score: terms.filter((t) =>
        (s.label + " " + s.text).toLowerCase().includes(t),
      ).length,
    }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, 6)
    .sort((a, b) => a.i - b.i);
  const selection =
    offset > 0
      ? text.slice(offset, nextOffset)
      : direct && previews.length >= 3
        ? previews
            .map(({ s }) => s.label + "\n" + s.text.slice(0, 320))
            .join("\n\n")
        : chunks
            .map((chunk, i) => ({
              chunk,
              i,
              score:
                terms.filter((t) => chunk.toLowerCase().includes(t)).length +
                (i === 0 ? 0.5 : 0),
            }))
            .sort((a, b) => b.score - a.score || a.i - b.i)
            .slice(0, direct ? 5 : 2)
            .sort((a, b) => a.i - b.i)
            .map((r) => r.chunk.trim())
            .join(" … ");
  return {
    title: (title || new URL(page.url).hostname).slice(0, 140),
    url: page.url,
    text: selection,
    ...(direct
      ? { headings, nextOffset: nextOffset < text.length ? nextOffset : null }
      : {}),
  };
}
export function links(body) {
  const out = new Set();
  walk(parse(body), (n) => {
    if (
      n.tagName === "a" &&
      attr(n, "class")?.split(/\s+/).includes("result__a")
    ) {
      try {
        const target = new URL(attr(n, "href"), "https://duckduckgo.com");
        const href = target.hostname.endsWith("duckduckgo.com")
          ? target.searchParams.get("uddg")
          : target.href;
        if (href) out.add(publicUrl(href).href);
      } catch {}
      return false;
    }
    if (attr(n, "data-type") !== "web") return;
    let href, cite;
    walk(n, (c) => {
      if (!href && c.tagName === "a") href = attr(c, "href");
      if (!cite && c.tagName === "cite")
        cite = content(c)
          .replace(/https:\/\/\s+/, "https://")
          .replace(/\s*›\s*/g, "/");
    });
    if (
      href?.startsWith("/go/") &&
      cite &&
      /^https:\/\/[a-z0-9.-]+(?:\/[a-z0-9._~%/-]*)?$/i.test(cite)
    )
      href = cite;
    if (href)
      try {
        out.add(publicUrl(new URL(href, "https://search.brave.com")).href);
      } catch {}
    return false;
  });
  return [...out];
}
export async function research(input, fetchPage = download) {
  const query = String(input.query || "")
    .trim()
    .slice(0, 280);
  const offset = Number.isInteger(input.offset)
    ? Math.max(0, Math.min(120000, input.offset))
    : 0;
  const failures = [];
  const requested = Array.isArray(input.urls) ? input.urls.slice(0, 3) : [];
  const urls = [];
  for (const raw of requested) {
    try {
      urls.push(publicUrl(raw).href);
    } catch {
      failures.push({ host: "", reason: "Public HTTPS link required" });
    }
  }
  if (requested.length && !urls.length)
    return { sources: [], failures, checkedAt: new Date().toISOString() };
  if (!urls.length && !query) throw Error("Missing question");
  const timeout = AbortSignal.timeout(13500);
  const load = async (url, ms) =>
    fetchPage(url, AbortSignal.any([timeout, AbortSignal.timeout(ms)]));
  async function search() {
    const groups = await Promise.all(
      [
        "https://search.brave.com/search?q=",
        "https://html.duckduckgo.com/html/?q=",
      ].map(async (base) => {
        try {
          return links(
            (await load(base + encodeURIComponent(query), 4000)).body,
          );
        } catch {
          return [];
        }
      }),
    );
    const results = new Set();
    for (let i = 0; i < 5; i++)
      for (const group of groups) if (group[i]) results.add(group[i]);
    return [...results].slice(0, 5);
  }
  async function wiki() {
    const page = await load(
      "https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=3&srsearch=" +
        encodeURIComponent(query),
      3500,
    );
    return JSON.parse(page.body).query.search.map(
      (m) =>
        "https://en.wikipedia.org/wiki/" +
        encodeURIComponent(m.title.replaceAll(" ", "_")),
    );
  }
  const sources = [];
  async function collect(targets) {
    const results = await Promise.allSettled(
      targets.map(async (url) => {
        let page;
        try {
          page = await load(url, 4000);
        } catch (error) {
          const retryable =
            error.name === "TimeoutError" ||
            ["Temporary server error", "ECONNRESET", "EAI_AGAIN"].includes(
              error.code || error.message,
            );
          if (!urls.length || !retryable || timeout.aborted) throw error;
          page = await load(url, 4000);
        }
        return extract(page, query, offset, urls.length > 0);
      }),
    );
    for (const [index, result] of results.entries()) {
      if (result.status !== "fulfilled") {
        if (urls.length) {
          const message = result.reason?.message || "";
          const reason =
            result.reason?.name === "TimeoutError"
              ? "Timed out"
              : /^(HTTP \d{3}|Rate limited|Temporary server error|Unsupported page format|No accessible text|Page too large|Public HTTPS pages only|Non-public host|Redirect limit)$/.test(
                    message,
                  )
                ? message
                : "Connection failed";
          failures.push({ host: new URL(targets[index]).hostname, reason });
        }
        continue;
      }
      const s = result.value,
        host = new URL(s.url).hostname.replace(/^www\./, "");
      if (
        host === "search.brave.com" ||
        sources.some(
          (x) =>
            x.url === s.url ||
            (!urls.length &&
              new URL(x.url).hostname.replace(/^www\./, "") === host),
        )
      )
        continue;
      if (sources.length >= 3) break;
      sources.push(s);
      if (sources.length === 3) break;
    }
  }
  if (urls.length) await collect(urls);
  else {
    await collect(await search().catch(() => []));
    if (sources.length < 2 && !timeout.aborted)
      await collect(await wiki().catch(() => []));
  }
  return { sources, failures, checkedAt: new Date().toISOString() };
}
export default async function handler(request) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  try {
    return Response.json(await research(await request.json()), {
      headers: { "cache-control": "no-store" },
    });
  } catch {
    return Response.json(
      { error: "Unable to fetch public pages" },
      { status: 400 },
    );
  }
}
