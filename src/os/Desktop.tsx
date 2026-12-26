import { useState, useEffect, useRef } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  ArrowUp,
  AudioLines,
  Box,
  Braces,
  Clock3,
  Command,
  FileText,
  Folder,
  GitBranch,
  History,
  Layers,
  Orbit,
  Pause,
  Play,
  Plus,
  Settings2,
  Square,
  Terminal,
  X,
  Maximize2,
  Wand2,
  Globe,
  Copy,
} from "lucide-react";
import { db } from "../database/db";
import { useChatStore } from "../store/chatStore";
import { MarkdownRenderer } from "../components/markdown/MarkdownRenderer";
import { Core } from "./Core";
import { Workspace } from "./Workspace";
import "./desktop.css";

const apps = [
  ["Files", Folder],
  ["Terminal", Terminal],
  ["GitHub", GitBranch],
  ["Skills", Layers],
  ["Tools", Box],
  ["History", History],
] as const;
const skills = [
  [
    "Code review",
    "Find correctness bugs, rank them by impact and propose minimal patches with tests.",
  ],
  [
    "Research brief",
    "Separate evidence from assumptions. Give a short brief and list what still needs verification.",
  ],
  [
    "Marathi editor",
    "Rewrite the following in natural conversational Marathi, preserving its meaning and technical details.",
  ],
  [
    "Build planner",
    "Split this project into milestones, dependencies and acceptance tests.",
  ],
];
export function Desktop({
  send,
  settings,
  expand,
}: {
  send: (s: string, id: string) => Promise<void>;
  settings: () => void;
  expand: () => void;
}) {
  const {
    activeChatId,
    setActiveChatId,
    isStreaming,
    abortController,
    activeModel,
    isWebSearchActive,
    setWebSearchActive,
  } = useChatStore();
  const [tab, setTab] = useState(""),
    [label, setLabel] = useState("Astra"),
    [chat, show] = useState(false);
  const [text, type] = useState(""),
    [paused, pause] = useState(
      () => matchMedia("(prefers-reduced-motion: reduce)").matches,
    );
  const [time, tick] = useState(new Date()),
    [pad, change] = useState(""),
    [info, report] = useState("");
  const input = useRef<HTMLTextAreaElement>(null),
    bottom = useRef<HTMLDivElement>(null),
    lock = useRef(false);
  const recent =
    useLiveQuery(() =>
      db.chats.orderBy("updatedAt").reverse().limit(50).toArray(),
    ) || [];
  const messages =
    useLiveQuery(
      () =>
        activeChatId && chat
          ? db.messages
              .where("[chatId+createdAt]")
              .between([activeChatId, 0], [activeChatId, Infinity])
              .reverse()
              .limit(40)
              .toArray()
          : [],
      [activeChatId, chat],
    ) || [];
  useEffect(() => {
    bottom.current?.parentElement?.scrollTo(0, 1e8);
  }, [messages[0]?.content, chat]);
  useEffect(() => {
    const timer = setInterval(() => tick(new Date()), 10000);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTab("");
      if ((e.ctrlKey || e.metaKey) && e.key === "k") {
        e.preventDefault();
        setTab("");
        input.current?.focus();
      }
    };
    window.addEventListener("keydown", key);
    return () => {
      clearInterval(timer);
      window.removeEventListener("keydown", key);
    };
  }, []);
  function ask(s: string) {
    if (text && text !== s && !confirm("Replace your unsent draft?")) return;
    type(s);
    setTab("");
    input.current?.focus();
  }
  async function submit() {
    const prompt = text.trim();
    if (!prompt || isStreaming || lock.current) return;
    lock.current = true;
    try {
      let id = chat ? activeChatId : null;
      if (!id) {
        id = crypto.randomUUID();
        await db.chats.add({
          id,
          title: prompt.split("\n")[0].slice(0, 55),
          createdAt: Date.now(),
          updatedAt: Date.now(),
          pinned: 0,
        });
        setActiveChatId(id);
      }
      show(true);
      type("");
      setTab("");
      await send(prompt, id);
    } catch (e) {
      alert((e as Error).message);
    } finally {
      lock.current = false;
    }
  }
  const workspace = ["Files", "Terminal", "GitHub"].includes(tab);
  return (
    <main
      className={"astra " + (chat ? "talk " : "") + (paused ? "still" : "")}
    >
      <header>
        <button
          className="brand"
          onClick={() => {
            show(false);
            setTab("");
          }}
        >
          <Orbit />
          ASTRA <small>OS</small>
        </button>
        <span className="os-status">
          <i /> {isStreaming ? "Thinking" : "Ready"}
        </span>
        <div className="row">
          <span className="clock">
            {time.toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
          <button
            title={paused ? "Play motion" : "Pause motion"}
            onClick={() => pause(!paused)}
          >
            {paused ? <Play /> : <Pause />}
          </button>
          <button title="Settings" onClick={settings}>
            <Settings2 />
          </button>
        </div>
      </header>
      <div className="universe">
        <Core active={isStreaming} paused={paused || !!tab} />
      </div>
      {!chat ? (
        <section className="welcome">
          <div className="eyebrow">
            <span /> ARTHA GPT <span />
          </div>
          <h1>What shall we build?</h1>
        </section>
      ) : (
        <section className="conversation">
          <div className="row">
            <button onClick={() => show(false)}>
              <Plus />
              New chat
            </button>
            <button onClick={expand}>
              <Maximize2 />
              Full chat
            </button>
          </div>
          <div className="thread">
            {messages
              .slice()
              .reverse()
              .map((m) => (
                <div className={"bubble " + m.role} key={m.id}>
                  {m.role === "user" ? (
                    m.content
                  ) : (
                    <>
                      <b>
                        <Orbit /> ASTRA
                      </b>
                      {m.status === "streaming" ? (
                        <span className="thinking">Thinking…</span>
                      ) : (
                        <MarkdownRenderer content={m.content} />
                      )}
                    </>
                  )}
                </div>
              ))}
            <div ref={bottom} />
          </div>
        </section>
      )}
      <div className="controls">
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <textarea
            ref={input}
            aria-label="Ask Astra"
            placeholder="Ask Astra or start a project…"
            value={text}
            rows={1}
            onChange={(e) => type(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                matchMedia("(pointer:fine)").matches
              ) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <div className="row">
            <button
              type="button"
              title="Open files"
              onClick={() => setTab("Files")}
            >
              <Plus />
            </button>
            <button
              type="button"
              title="Web search"
              aria-pressed={isWebSearchActive}
              onClick={() => setWebSearchActive(!isWebSearchActive)}
            >
              <Globe />
            </button>
            <button type="button" onClick={settings}>
              {activeModel.includes("120") ? "GPT-OSS 120B" : "GPT-OSS 20B"}
            </button>
            <button
              className="send"
              aria-label={isStreaming ? "Stop" : "Send"}
              type="submit"
              onClick={(e) => {
                if (isStreaming) {
                  e.preventDefault();
                  abortController?.abort();
                }
              }}
            >
              {isStreaming ? <Square /> : <ArrowUp />}
            </button>
          </div>
        </form>
        <nav>
          {apps.map(([name, Icon]) => (
            <button
              key={name}
              aria-pressed={tab === name}
              onClick={() => setTab(tab === name ? "" : name)}
            >
              <Icon />
              {name}
            </button>
          ))}
        </nav>
      </div>
      {!chat && (
        <>
          <button className="side left" onClick={() => setTab("Files")}>
            <Folder />
            <small>WORKSPACE</small>
            {label}
          </button>
          <button className="side right" onClick={() => setTab("History")}>
            <Clock3 />
            <small>RESUME</small>
            {recent[0]?.title || "Chat history"}
          </button>
        </>
      )}
      <footer>
        <span>
          <AudioLines /> ARTHA / 01
        </span>
        <button onClick={expand}>Classic workspace ↗</button>
        <span>
          <Command /> K &nbsp; Focus
        </span>
      </footer>
      <div
        hidden={!tab}
        className="shade"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setTab("");
        }}
      >
        <section className="os-window" role="dialog" aria-label={tab}>
          <div className="bar">
            <Orbit />
            <h2>{tab}</h2>
            <button title="Close" onClick={() => setTab("")}>
              <X />
            </button>
          </div>
          <div className="pane">
            <div hidden={!workspace}>
              <Workspace
                tab={tab}
                ask={ask}
                setTab={setTab}
                setLabel={setLabel}
              />
            </div>
            {tab === "History" && (
              <>
                <button
                  onClick={() => {
                    show(false);
                    setTab("");
                  }}
                >
                  <Plus />
                  New chat
                </button>
                {!recent.length && (
                  <p>Your recent conversations will appear here.</p>
                )}
                {recent.map((r) => (
                  <button
                    className="tile"
                    key={r.id}
                    onClick={() => {
                      setActiveChatId(r.id);
                      show(true);
                      setTab("");
                    }}
                  >
                    <History />
                    {r.title}
                  </button>
                ))}
              </>
            )}
            {tab === "Skills" && (
              <>
                <p>
                  Choose a skill, add your task and send. Open a .md file in
                  Files to use your own.
                </p>
                {skills.map(([name, prompt]) => (
                  <button
                    className="tile"
                    key={name}
                    onClick={() => ask(prompt + "\n\n")}
                  >
                    <Wand2 />
                    <div>
                      {name}
                      <p>{prompt}</p>
                    </div>
                  </button>
                ))}
              </>
            )}
            {tab === "Tools" && (
              <>
                <p>
                  Local scratchpad · {pad.length} characters ·{" "}
                  {pad.trim() ? pad.trim().split(/\s+/).length : 0} words
                </p>
                <textarea
                  className="editor"
                  value={pad}
                  placeholder="Paste JSON or notes…"
                  onChange={(e) => {
                    change(e.target.value);
                    report("");
                  }}
                />
                <div className="row">
                  <button
                    onClick={() => {
                      try {
                        change(JSON.stringify(JSON.parse(pad), null, 2));
                        report("Valid JSON");
                      } catch {
                        report("Invalid JSON");
                      }
                    }}
                  >
                    <Braces />
                    Format JSON
                  </button>
                  <button
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(pad);
                        report("Copied");
                      } catch {
                        report("Copy unavailable");
                      }
                    }}
                  >
                    <Copy />
                    Copy
                  </button>
                  <button onClick={() => ask("Summarize these notes\n" + pad)}>
                    <FileText />
                    Summarize
                  </button>
                </div>
                <p>{info}</p>
              </>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
