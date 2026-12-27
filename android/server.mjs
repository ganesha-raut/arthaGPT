import { reviewedSearch } from "./web-search.mjs";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { extname, resolve } from "node:path";
import { spawn } from "node:child_process";
import { device, launch } from "./device.mjs";
import { archive } from "./repository.mjs";
import { complete, catalog } from "./chat.mjs";
const root = resolve("dist");
const key = process.env.GROQ_API_KEY;
delete process.env.GROQ_API_KEY;
const gatewayKey = process.env.ARTHA_API_KEY;
delete process.env.ARTHA_API_KEY;
const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
};
createServer(async (req, res) => {
  try {
    if (
      !["localhost:5173", "127.0.0.1:5173"].includes(req.headers.host) ||
      (req.headers.origin &&
        req.headers.origin !== "http://" + req.headers.host)
    )
      return res.writeHead(403).end();
    res.setHeader("X-Frame-Options", "DENY");
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/.netlify/functions/chat" && req.method === "GET")
      return res.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify(await catalog(gatewayKey,key)));
    if (url.pathname === "/device") return await device(req, res);
    if (url.pathname === "/.netlify/functions/repository") {
      const r = await archive(url.searchParams.get("repo") || "");
      return res
        .writeHead(r.status, { "Content-Type": r.headers.get("content-type") })
        .end(new Uint8Array(await r.arrayBuffer()));
    }
    if (
      ["/.netlify/functions/chat", "/.netlify/functions/web-search"].includes(
        url.pathname,
      ) &&
      req.method === "POST"
    ) {
      let data = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        data += chunk;
        if (data.length > 1000000) throw Error();
      }
      if (url.pathname.endsWith("/web-search"))
        return res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify(await reviewedSearch(JSON.parse(data), key)));
      const result = await complete(JSON.parse(data), key, gatewayKey);
      if (result.type) {
        res.writeHead(200,{"Content-Type":result.type});
        for await (const chunk of result.body) res.write(chunk);
        return res.end();
      }
      return res
        .writeHead(result.status, { "Content-Type": "application/json" })
        .end(result.body);
    }
    if (url.pathname.startsWith("/.netlify/")) return res.writeHead(404).end();
    let file = resolve(root, "." + url.pathname);
    if (
      !file.startsWith(root + "/") ||
      !existsSync(file) ||
      !statSync(file).isFile()
    )
      file = root + "/index.html";
    res.setHeader(
      "Content-Type",
      types[extname(file)] || "application/octet-stream",
    );
    if (file === root + "/index.html")
      return res.end(
        readFileSync(file, "utf8").replace(
          "<head>",
          "<head><script>" + readFileSync("bridge.js", "utf8") + "</script>",
        ),
      );
    res.end(readFileSync(file));
  } catch {
    res.writeHead(500).end();
  }
}).listen(5173, "127.0.0.1", () => {
  const url = "http://localhost:5173/" + launch;
  console.log(
    "Open this private link in Chrome. Do not share it. Ctrl+C stops Astra.\n" +
      url,
  );
  if (process.env.TERMUX_VERSION)
    spawn("termux-open-url", [url]).on("error", () => {});
});
