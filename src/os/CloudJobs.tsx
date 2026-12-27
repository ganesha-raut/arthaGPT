import { useState, useEffect } from "react";
import { account, cloudFetch, cloudRoot } from "../cloud";
import { MarkdownRenderer } from "../components/markdown/MarkdownRenderer";
import { write } from "./files";
import { useChatStore } from "../store/chatStore";
import { LogOut, Cloud, Play, Download } from "lucide-react";
type Job = {
  id: string;
  prompt: string;
  mode: string;
  model: string;
  status: string;
  phase: string;
  result: string;
  created: number;
};
export function CloudJobs() {
  const { activeModel } = useChatStore();
  const [jobs, setJobs] = useState<Job[]>([]),
    [mode, setMode] = useState("draft"),
    [prompt, setPrompt] = useState(""),
    [note, setNote] = useState(""),
    [busy, setBusy] = useState(false),
    [live, setLive] = useState(false);
  async function refresh() {
    const r = await cloudFetch("/api/jobs");
    if (r.ok) setJobs(await r.json());
  }
  useEffect(() => {
    let disposed = false;
    const ws = new WebSocket(
      (location.protocol === "https:" ? "wss://" : "ws://") +
        location.host +
        "/api/events?user=" +
        encodeURIComponent(account),
    );
    ws.onopen = () => setLive(true);
    ws.onmessage = (e) => setJobs(JSON.parse(e.data));
    ws.onclose = () => {
      if (!disposed) setLive(false);
    };
    const poll = setInterval(() => {
      if (ws.readyState !== 1)
        void refresh().catch(() => setNote("Reconnecting…"));
    }, 6000);
    void refresh().catch(() => setNote("Unable to load tasks"));
    return () => {
      disposed = true;
      ws.close();
      clearInterval(poll);
    };
  }, []);
  async function action(path: string, body: object = {}) {
    setBusy(true);
    setNote("");
    try {
      const r = await cloudFetch("/api/" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw Error((await r.json()).detail || "Task unavailable");
      if (path === "logout") {
        location.replace("/");
        return;
      }
      if (path === "jobs") setPrompt("");
      await refresh();
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="jobs">
      <div className="row">
        <Cloud size={18} />
        <strong>{live ? "Live updates" : "Checking for updates"}</strong>
        <button onClick={() => void action("logout")}>
          <LogOut size={15} />
          Sign out
        </button>
      </div>
      <p>
        Run a task on the server and return here for the result. Chat history
        stays in this browser.
      </p>
      <div className="row">
        {["draft", "research", "audit", "python", "node"].map((m) => (
          <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
            {m === "python"
              ? "Python"
              : m === "node"
                ? "Node.js"
                : m === "audit"
                  ? "Workspace audit"
                  : m === "research"
                    ? "Web research"
                    : "Write a draft"}
          </button>
        ))}
      </div>
      <textarea
        aria-label="Background task"
        maxLength={mode === "research" ? 280 : 4000}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder={
          mode === "research" ? "Public search query" : "What should Artha do?"
        }
      />
      <p>
        {["python", "node"].includes(mode)
          ? "Generate and run one offline script. On failure, share diagnostics with the selected model for one repair. Review before saving."
          : mode === "audit"
            ? "Shares cloud file names and JSON validation results with the selected provider."
            : mode === "research"
              ? "Public search only. Keep private data out of your query."
              : "Uses the selected chat model."}
      </p>
      <div className="row">
        <button
          className="start-task"
          disabled={
            busy ||
            !prompt.trim() ||
            (mode === "research" && prompt.length > 280)
          }
          onClick={() =>
            void action("jobs", { mode, prompt, model: activeModel })
          }
        >
          <Play size={15} />
          {["python", "node"].includes(mode) ? "Build & run" : "Run task"}
        </button>
        <small>{activeModel}</small>
      </div>
      {note && <p role="status">{note}</p>}
      <h3>Recent tasks</h3>
      {jobs.map((j) => {
        const script =
          j.result && ["python", "node"].includes(j.mode)
            ? (JSON.parse(j.result) as {
                source: string;
                output: string;
                attempt: number;
              })
            : null;
        return (
          <details key={j.id}>
            <summary>
              <strong>{j.phase}</strong> · {j.prompt.slice(0, 80)}
            </summary>
            <p>
              {j.model} · {new Date(j.created * 1000).toLocaleString()}
            </p>
            {["queued", "running"].includes(j.status) && (
              <button
                disabled={busy}
                onClick={() => void action("jobs/" + j.id + "/cancel")}
              >
                Cancel
              </button>
            )}
            {j.result && (
              <>
                {script ? (
                  <>
                    <p>Attempt {script.attempt} · Offline run</p>
                    <pre className="run-output">{script.output}</pre>
                    <pre className="run-output">{script.source}</pre>
                  </>
                ) : (
                  <MarkdownRenderer content={j.result} />
                )}
                <button
                  onClick={async () => {
                    const path =
                      "Documents/" +
                      j.mode +
                      "-" +
                      j.id.slice(0, 8) +
                      (script ? (j.mode === "python" ? ".py" : ".cjs") : ".md");
                    try {
                      await write(
                        cloudRoot!,
                        path,
                        script ? script.source : j.result,
                      );
                      setNote("Saved in " + path);
                    } catch (e) {
                      setNote((e as Error).message);
                    }
                  }}
                >
                  <Download size={16} />
                  Save to cloud files
                </button>
              </>
            )}
          </details>
        );
      })}
    </div>
  );
}
