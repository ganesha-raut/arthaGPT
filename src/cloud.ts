export const account =
  typeof document === "undefined"
    ? ""
    : document.querySelector<HTMLMetaElement>('meta[name="artha-user"]')
        ?.content || "";
export function cloudFetch(path: string, init: RequestInit = {}) {
  if (!path.startsWith("/api/")) throw Error("Unknown cloud endpoint");
  const headers = new Headers(init.headers);
  headers.set("X-Artha-User", account);
  return fetch(path, {
    ...init,
    headers,
    redirect: "error",
    cache: "no-store",
  }).then((r) => {
    if (r.headers.get("x-account-changed")) location.reload();
    return r;
  });
}
export function aiFetch(path: string, init?: RequestInit) {
  return account
    ? cloudFetch(path.replace("/.netlify/functions/", "/api/ai/"), init)
    : fetch(path, init);
}

async function request(
  op: string,
  path: string,
  body?: Blob | string,
  version?: string,
) {
  const r = await cloudFetch(
    "/api/files/" + op + "?path=" + encodeURIComponent(path),
    {
      method: body === undefined ? "GET" : "POST",
      body,
      headers: version ? { "If-Match": version } : {},
    },
  );
  if (!r.ok) {
    const msg = await r.json().catch(() => ({}));
    throw new DOMException(
      msg.detail || "Cloud file unavailable",
      r.status === 404 ? "NotFoundError" : "InvalidStateError",
    );
  }
  return r;
}

function directory(prefix: string): any {
  const full = (name: string) => (prefix ? prefix + "/" + name : name);
  const listed = new Map<string, string>();
  async function ensure(name: string, kind: string, create = false) {
    const path = full(name);
    try {
      const row = await (await request("stat", path)).json();
      if (row.kind !== kind)
        throw new DOMException("Different entry type", "TypeMismatchError");
      return row;
    } catch (e) {
      if (!create || (e as Error).name !== "NotFoundError") throw e;
      return (
        await request(kind === "file" ? "create" : "mkdir", path, "")
      ).json();
    }
  }
  return {
    name: prefix.split("/").pop() || "Artha Cloud",
    kind: "directory",
    cloud: true,
    async *values() {
      const rows = await (await request("list", prefix)).json();
      for (const row of rows) {
        listed.set(row.name, row.version);
        yield row;
      }
    },
    async getDirectoryHandle(
      name: string,
      opt?: FileSystemGetDirectoryOptions,
    ) {
      await ensure(name, "directory", opt?.create);
      return directory(full(name));
    },
    async getFileHandle(name: string, opt?: FileSystemGetFileOptions) {
      const row = await ensure(name, "file", opt?.create);
      return {
        name,
        kind: "file",
        async getFile() {
          const r = await request("read", full(name));
          row.version = r.headers.get("etag");
          return Object.assign(new File([await r.blob()], name), {
            version: row.version,
          });
        },
        async createWritable() {
          let data: string | Blob = "";
          return {
            write: async (v: string | Blob) => {
              data = v;
            },
            close: async () => {
              await request("write", full(name), data, row.version);
            },
          };
        },
      };
    },
    async removeEntry(name: string) {
      const version =
        listed.get(name) ||
        (await (await request("stat", full(name))).json()).version;
      await request("delete", full(name), "", version);
    },
  };
}
export const cloudRoot: FileSystemDirectoryHandle | undefined = account
  ? directory("")
  : undefined;

export async function saveCloudFile(
  path: string,
  body: Blob | string,
  original?: File,
) {
  const version = (original as (File & { version?: string }) | undefined)
    ?.version;
  if (original && !version) throw Error("Reopen the cloud file before saving.");
  await request(original ? "write" : "create", path, body, version);
}
