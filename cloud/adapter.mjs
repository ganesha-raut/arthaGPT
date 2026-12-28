// Private stdin/stdout adapter. No listener, shell, dynamic imports or request-supplied destination.
import chat from "../netlify/functions/chat.mjs";
import web from "../netlify/functions/web-search.mjs";
import repo from "../netlify/functions/repository.mjs";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { once } from "node:events";
const { op, method, query, data } = JSON.parse(readFileSync(0, "utf8"));
const url = new URL("https://local.invalid/");
url.search = new URLSearchParams(query || {});
const req = new Request(url, {
  method,
  body: method === "POST" ? JSON.stringify(data) : undefined,
});
async function run() {
  if (op === "compile") return (await import("../netlify/functions/compile.mjs")).default(req);
  if (op === "chat") return chat(req);
  if (op === "web-search" && data.transport === "curl" && data.urls?.length === 1) {
    const {curlPage} = await import("../netlify/functions/curl.mjs");
    const {extract} = await import("../netlify/functions/web-search.mjs");
    try {
      const page=await curlPage(data.urls[0],AbortSignal.timeout(12000));
      const source=/^text\/html|^application\/xhtml/i.test(page.type)
        ? extract(page,String(data.query||""),0,true)
        : {url:page.url,title:new URL(page.url).hostname,text:page.body.slice(0,2600)};
      if(!source.text.trim()) throw Error("Empty response");
      return Response.json({sources:[source],failures:[],transport:"curl"});
    } catch(e) {
      const reason=/^(HTTP \d+|Non-public host|Public HTTPS pages only|Redirect limit|Empty response|Unsupported page format)$/.test(e.message)?e.message:"HTTPS request failed";
      return Response.json({sources:[],failures:[{reason}],transport:"curl"});
    }
  }
  if (op === "web-search") return web(req);
  if (op === "repository") return repo(req);
  if (op === "youtube-transcript" && /^[\w-]{11}$/.test(query.v || "")) {
    const { handler } = createRequire(import.meta.url)("./transcript.cjs");
    const r = await handler({
      queryStringParameters: { v: query.v },
      httpMethod: "GET",
    });
    return new Response(r.body, {
      status: r.statusCode,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (op === "generate-title")
    return Response.json({
      status: "success",
      title: String(data.message || "")
        .trim()
        .slice(0, 65),
    });
  if (op === "generate-image" && process.env.IMAGE_API_URL) {
    const r = await fetch(process.env.IMAGE_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: data.prompt }),
      redirect: "error",
    });
    const obj = await r.json();
    const imageUrl = obj.imageUrl || obj.url;
    if (typeof imageUrl === "string" && imageUrl.startsWith("https://"))
      return Response.json({ status: "success", imageUrl });
  }
  return Response.json({ error: "Feature not configured" }, { status: 503 });
}
const r = await run();
process.stdout.write(
  JSON.stringify([
    r.status,
    r.headers.get("Content-Type") || "application/json",
  ]) + "\n",
);
if (r.body)
  for await (const chunk of r.body)
    if (!process.stdout.write(chunk)) await once(process.stdout, "drain");
