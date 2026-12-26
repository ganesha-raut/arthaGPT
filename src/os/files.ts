import { unzipSync, zipSync } from "fflate";
export type Root = FileSystemDirectoryHandle;
export const picker = (window as any).showDirectoryPicker;
export async function localRoot() {
  const root = await (
    await navigator.storage.getDirectory()
  ).getDirectoryHandle("Astra", {
    create: true,
  });
  await Promise.all(
    "Desktop Documents Projects GitHub Skills Tools Memory Downloads System"
      .split(" ")
      .map((name) => root.getDirectoryHandle(name, { create: true })),
  );
  return root;
}
export function parts(path: string) {
  const names = path.split("/");
  if (
    names.some(
      (n) =>
        !n ||
        n === "." ||
        n === ".." ||
        /[\\:\x00-\x1f]/.test(n) ||
        n === ".git",
    ) ||
    names.length > 32
  )
    throw Error("Invalid path inside workspace");
  return names;
}
export async function folder(root: Root, path: string, create = false) {
  if (path)
    for (const n of parts(path))
      root = await root.getDirectoryHandle(n, { create });
  return root;
}
export async function list(root: Root, path: string) {
  const dir = await folder(root, path);
  const result: FileSystemHandle[] = [];
  for await (const item of (dir as any).values())
    if (item.name !== ".git") result.push(item);
  return result.sort(
    (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name),
  );
}
export async function read(root: Root, path: string) {
  const names = parts(path),
    name = names.pop()!;
  const dir = await folder(root, names.join("/"));
  return (await dir.getFileHandle(name)).getFile();
}
export async function textFile(file: File) {
  if (file.size > 512000) throw Error("Text editor limit is 500 KB");
  const content = new TextDecoder("utf-8", { fatal: true }).decode(
    await file.arrayBuffer(),
  );
  if (content.includes("\0")) throw Error("Binary file. Use Download.");
  return content;
}
export async function write(
  root: Root,
  path: string,
  body: string | Blob,
  replace = false,
) {
  const names = parts(path),
    name = names.pop()!;
  const dir = await folder(root, names.join("/"), true);
  if (!replace) {
    try {
      await dir.getFileHandle(name);
      throw Error("File already exists");
    } catch (e) {
      if ((e as Error).name !== "NotFoundError") throw e;
    }
  }
  const handle = await dir.getFileHandle(name, { create: true });
  const stream = await handle.createWritable();
  await stream.write(body);
  await stream.close();
}
export async function importZip(root: Root, blob: Blob, name: string) {
  if (blob.size > 16000000) throw Error("ZIP limit is 16 MB");
  let count = 0,
    size = 0;
  const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()), {
    filter: (f) => {
      if (f.name.endsWith("/") || f.name.split("/").includes(".git"))
        return false;
      parts(f.name);
      size += f.originalSize;
      if (++count > 1500 || size > 32000000)
        throw Error("Limit is 1500 files or 32 MB unpacked");
      return true;
    },
  });
  const keys = Object.keys(entries);
  if (!keys.length) throw Error("Empty ZIP");
  const nested = keys.every((k) => k.startsWith(keys[0].split("/")[0] + "/"));
  const base = name + "-" + crypto.randomUUID().slice(0, 6);
  for (const k of keys)
    await write(
      root,
      base + "/" + (nested ? k.slice(k.indexOf("/") + 1) : k),
      new Blob([new Uint8Array(entries[k])]),
    );
  return base;
}
export function download(file: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export async function backup(root: Root, base: string) {
  const files: Record<string, Uint8Array> = Object.create(null);
  let total = 0,
    count = 0;
  async function visit(path: string) {
    for (const entry of await list(root, path)) {
      const next = path ? path + "/" + entry.name : entry.name;
      if (entry.kind === "directory") await visit(next);
      else {
        const f = await read(root, next);
        if (++count > 2000 || (total += f.size) > 40000000)
          throw Error("Select a smaller subfolder");
        files["Astra/" + next] = new Uint8Array(await f.arrayBuffer());
      }
    }
  }
  await visit(base);
  download(
    new Blob([new Uint8Array(zipSync(files, { level: 0 }))]),
    "Astra.zip",
  );
}
