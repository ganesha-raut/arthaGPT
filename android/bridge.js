{
  const session = location.hash.slice(1);
  if (/^[0-9a-f]{64}$/.test(session)) {
    history.replaceState(null, "", location.pathname);
    async function call(op, path, body) {
      const result = await fetch("/device", {
        method: "POST",
        headers: {
          "X-Astra": session,
          "X-Request": encodeURIComponent(JSON.stringify({ op, path })),
        },
        body,
      });
      if (!result.ok)
        throw new DOMException(
          "Cannot access Android file",
          result.status === 404 ? "NotFoundError" : "NotAllowedError",
        );
      return result;
    }
    function directory(path) {
      async function ensure(name, kind, options) {
        const dest = [...path, name];
        try {
          if ((await (await call("stat", dest)).text()) !== kind)
            throw Error("Name in use");
        } catch (e) {
          if (!options?.create || e.name !== "NotFoundError") throw e;
          await call(kind === "file" ? "create" : "mkdir", dest);
        }
        return dest;
      }
      return {
        name: path.at(-1) || "Android · Astra",
        async *values() {
          yield* await (await call("list", path)).json();
        },
        async getDirectoryHandle(name, options) {
          return directory(await ensure(name, "directory", options));
        },
        async getFileHandle(name, options) {
          const dest = await ensure(name, "file", options);
          return {
            async getFile() {
              return new File([await (await call("read", dest)).blob()], name);
            },
            async createWritable() {
              return {
                write: (body) => call("write", dest, body),
                close: async () => {},
              };
            },
          };
        },
        removeEntry: (name) => call("delete", [...path, name]),
      };
    }
    window.astraFolder = directory([]);
  }
}
