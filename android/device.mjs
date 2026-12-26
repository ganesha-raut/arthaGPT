import { randomBytes } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  writeFile,
  readdir,
  realpath,
  unlink,
  rmdir,
} from "node:fs/promises";
import { join } from "node:path";

const token = randomBytes(32).toString("hex");
const dir = process.env.ASTRA_DIR;
if (dir && (await lstat(dir)).isSymbolicLink())
  throw Error("No linked workspace");
const root = dir && (await realpath(dir));
export const launch = root ? "#" + token : "";

export async function device(req, res) {
  if (
    !root ||
    req.method !== "POST" ||
    req.headers["x-astra"] !== token ||
    req.headers.origin !== "http://" + req.headers.host
  )
    return res.writeHead(403).end();
  try {
    const { op, path } = JSON.parse(
      decodeURIComponent(req.headers["x-request"]),
    );
    if (
      !Array.isArray(path) ||
      path.length > 32 ||
      (!path.length && op !== "list")
    )
      throw Error();
    let target = root,
      info;
    for (const part of path) {
      if (
        typeof part !== "string" ||
        !part ||
        part === "." ||
        part === ".." ||
        part === ".git" ||
        /[\\/\x00-\x1f]/.test(part)
      )
        throw Error();
      target = join(target, part);
      info = await lstat(target).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
      if (info && !info.isDirectory() && (!info.isFile() || info.nlink > 1))
        throw Error();
    }
    res.setHeader("Cache-Control", "no-store");
    if (op === "list") {
      const items = await readdir(target, { withFileTypes: true });
      return res.end(
        JSON.stringify(
          items
            .filter((i) => i.isFile() || i.isDirectory())
            .map((i) => ({
              name: i.name,
              kind: i.isFile() ? "file" : "directory",
            })),
        ),
      );
    }
    if (op === "mkdir") {
      await mkdir(target);
      return res.end();
    }
    if (op === "write" || op === "create") {
      const chunks = [];
      let size = 0;
      for await (const buf of req) {
        if ((size += buf.length) > 40000000) throw Error();
        chunks.push(buf);
      }
      await writeFile(target, Buffer.concat(chunks), {
        flag: op === "create" ? "wx" : "w",
      });
      return res.end();
    }
    if (!info) return res.writeHead(404).end();
    if (op === "stat") return res.end(info.isFile() ? "file" : "directory");
    if (op === "delete") {
      if (info.isFile()) await unlink(target);
      else await rmdir(target);
      return res.end();
    }
    if (op === "read" && info.isFile() && info.size <= 40000000)
      return res.end(await readFile(target));
    throw Error();
  } catch {
    res.writeHead(400).end("Check path, file size and folder permissions.");
  }
}
