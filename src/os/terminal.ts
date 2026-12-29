import { toolMiddleware } from "./middleware.ts";

export function redact(value: string) {
  return value.replace(
    /(?:gsk_|sk_live_|sb_secret_|sk-|gh[pousr]_|github_pat_|Bearer\s+)[\w.\-]+|(?:api[_-]?key|password|secret|access_token)["']?\s*[:=]\s*[^\n]+/gi,
    "[redacted]",
  );
}

// Tool arguments remain data. Never interpolate model text into a host shell.
export function command(name: string, args: Record<string, unknown>) {
  if (
    name === "shell" &&
    typeof args.command === "string" &&
    /^\s*curl(?:\s|$)/.test(args.command)
  ) {
    const match =
      /^\s*curl\s+(?:-[fsSL]+\s+)?(["']?)(https:\/\/[^\s"'<>|;]+)\1\s*$/.exec(
        args.command,
      );
    if (!match || !Array.isArray(args.files) || args.files.length)
      throw Error("Use curl with one public HTTPS URL and no attached files");
    name = "curl";
    args = { url: match[2] };
  }
  const target = String(
    args.command ||
      args.url ||
      args.path ||
      args.repo ||
      args.pattern ||
      args.query ||
      args.question ||
      args.name ||
      args.id ||
      "",
  );
  const isShell = name === "shell" || name === "start_task";
  const label = redact((isShell ? "$ " : name + " ") + target)
    .replace(/[\r\n]+/g, " ")
    .slice(0, 180);
  return { name, args, label };
}

export function syntaxCommand(path: string) {
  const arg = JSON.stringify(path);
  if (/\.py$/i.test(path)) return "python -m py_compile " + arg;
  if (/\.(js|cjs|mjs)$/i.test(path)) return "node --check " + arg;
  return "";
}

type ToolArgs = Record<string, unknown>;
type Run = (name: string, args: ToolArgs) => Promise<unknown>;
export function terminalSession(
  trace: string[],
  report: (text: string) => Promise<unknown>,
  signal: AbortSignal,
) {
  const middleware = toolMiddleware();
  const pending = new Map<string, string>();
  async function run(name: string, args: ToolArgs, invoke: Run) {
    signal.throwIfAborted();
    const task = command(name, args);
    const receipt = middleware.before(task.name, task.args);
    const started = performance.now();
    await report([...trace, "$ " + task.label].join("\n"));
    let output: unknown;
    try {
      output = await invoke(task.name, task.args);
    } catch (e) {
      signal.throwIfAborted();
      const reason = (e as Error).message;
      if (reason === "Declined" || reason === "Run declined")
        throw Error("Declined");
      output = { error: reason };
    }
    signal.throwIfAborted();
    const { ok, summary } = middleware.after(receipt, output);
    const value = output as Record<string, unknown>;
    const detail = [value?.runtime, summary, !ok && value?.stderr]
      .filter(Boolean)
      .join(" · ");
    trace.push(
      (ok ? "✓ " : "× ") +
        task.label +
        " · " +
        ((performance.now() - started) / 1000).toFixed(1) +
        "s" +
        (detail ? " " + redact(detail).slice(0, 200) : ""),
    );
    const key =
      task.name + " " + (task.name === "shell" ? task.label : receipt.path);
    if (
      [
        "create",
        "patch",
        "remove",
        "mkdir",
        "github",
        "shell",
        "check_json",
        "build_app",
        "curl",
      ].includes(task.name)
    ) {
      if (!ok) pending.set(key, task.label);
      else if (task.name !== "shell" || value.exitCode === 0)
        pending.delete(key);
      if (ok && task.name === "patch") pending.delete("create " + receipt.path);
      if (ok && task.name === "create") pending.delete("patch " + receipt.path);
    }
    await report(trace.join("\n"));
    return { receipt, output, ok, summary };
  }
  return { run, pending };
}
