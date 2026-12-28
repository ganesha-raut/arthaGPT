// A single public HTTPS GET. No shell, curlrc, caller-supplied proxy, credentials or automatic redirects.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { lookup } from "node:dns/promises";
import { publicAddress, publicUrl } from "./web-search.mjs";

const run = promisify(execFile);
export async function curlPage(
  raw,
  signal,
  hops = 0,
  resolve = lookup,
  execute = run,
) {
  if (hops > 4) throw Error("Redirect limit");
  const url = publicUrl(raw);
  const ips = await resolve(url.hostname, { family: 4, all: true });
  if (!ips.length || ips.some((r) => !publicAddress(r.address)))
    throw Error("Non-public host");
  signal.throwIfAborted();
  const { stdout } = await execute(
    "curl",
    [
      "--disable",
      "--silent",
      "--show-error",
      "--globoff",
      "--proto",
      "=https",
      "--resolve",
      url.hostname + ":443:" + ips[0].address,
      "--connect-timeout",
      "4",
      "--max-time",
      "9",
      "--max-filesize",
      "1800000",
      "--user-agent",
      "ArthaReader/1.0",
      "--write-out",
      "\n%{json}",
      "--",
      url.href,
    ],
    {
      signal,
      timeout: 10000,
      maxBuffer: 1900000,
      // An explicitly configured hosting proxy enforces egress and resolves
      // the target itself. Direct connections use the checked IP above.
      env: { PATH: "/usr/bin:/usr/local/bin:/bin",
        ...(process.env.HTTPS_PROXY ? { HTTPS_PROXY: process.env.HTTPS_PROXY } : {}),
        ...(process.env.SSL_CERT_FILE ? { CURL_CA_BUNDLE:process.env.SSL_CERT_FILE } : {})
      },
      encoding: "utf8",
    },
  );
  const end = stdout.lastIndexOf("\n");
  const {
    http_code: status,
    redirect_url: location,
    content_type: type,
  } = JSON.parse(stdout.slice(end + 1));
  if ([301, 302, 303, 307, 308].includes(status) && location)
    return curlPage(new URL(location, url), signal, hops + 1, resolve, execute);
  if (status !== 200) throw Error("HTTP " + status);
  if (
    !/^(?:text\/(?:plain|html|css|javascript)|application\/(?:json|javascript|xhtml\+xml))\b/i.test(
      type || "",
    )
  )
    throw Error("Unsupported page format");
  return { url: url.href, body: stdout.slice(0, end), type };
}
