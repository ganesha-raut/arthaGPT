// Task-local state. No file contents or permissions survive the run.
export function toolMiddleware() {
  const seen = new Set<string>();
  const failures = new Set<string>();
  const changing = new Set([
    "create",
    "patch",
    "remove",
    "mkdir",
    "github",
    "build_app",
  ]);
  function before(name: string, args: Record<string, unknown>) {
    if (!args || Array.isArray(args) || typeof args !== "object")
      throw Error("Expected named arguments");
    const path = typeof args.path === "string" ? args.path : "";
    if (
      [
        "outline",
        "check_json",
        "lines",
        "read_file",
        "patch",
        "remove",
        "create",
        "mkdir",
      ].includes(name) &&
      !path
    )
      throw Error("Supply a workspace file or folder path");
    if (name === "patch" && !seen.has(path))
      throw Error(
        "Inspect the target with read_file or lines first, then patch the exact text.",
      );
    const key = name + JSON.stringify(args, Object.keys(args).sort());
    if (failures.has(key))
      throw Error(
        "Already failed. Change the arguments or choose a different tool.",
      );
    return { name, path, key };
  }
  function after(call: ReturnType<typeof before>, output: unknown) {
    const value = output as Record<string, unknown>;
    const ok = !(
      value &&
      typeof value === "object" &&
      (!!value.error ||
        ("verified" in value && !value.verified) ||
        ("exitCode" in value && value.exitCode !== 0))
    );
    if (!ok) failures.add(call.key);
    if (
      ok &&
      (call.name === "lines" || call.name === "read_file") &&
      ((Array.isArray(output) && output.length) ||
        (value && Array.isArray(value.lines) && value.lines.length))
    )
      seen.add(call.path);
    if (ok && changing.has(call.name)) {
      seen.delete(call.path);
      failures.clear();
    }
    const summary = !ok
      ? String(
          value.error ||
            (value.exitCode !== undefined
              ? "Exit " + value.exitCode
              : "Verification failed"),
        )
      : call.name === "github" && value?.installed
        ? "Source imported · " +
          (value.files ? value.files + " files · " : "") +
          value.installed
        : value?.verified === true
          ? "Verified on disk" + (value.line ? " · line " + value.line : "")
          : Array.isArray(value?.hits)
            ? value.hits.length + " matches"
            : Array.isArray(output)
              ? output.length + " results"
              : value?.exitCode === 0
                ? "Exit 0"
                : "";
    if (ok && call.name === "build_app")
      return { ok, summary: "Saved " + value.dir };
    if (ok && Array.isArray(value?.rows))
      return { ok, summary: value.rows.length + " entries" };
    if (ok && Array.isArray(value?.sources))
      return {
        ok,
        summary:
          value.sources.length +
          " pages · " +
          value.sources
            .map((p: { url: string }) => new URL(p.url).hostname)
            .join(", "),
      };
    return { ok, summary };
  }
  return { before, after };
}
