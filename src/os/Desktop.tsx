import { account } from "../cloud";
import { CloudJobs } from "./CloudJobs";
import { useState, useEffect, useRef } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  Cloud,
  Grid3X3,
  ArrowUp,
  AudioLines,
  Clock3,
  Command,
  Folder,
  History,
  Orbit,
  Pause,
  Play,
  Plus,
  Settings2,
  Square,
  X,
  Maximize2,
  Globe,
} from "lucide-react";
import { db } from "../database/db";
import { useChatStore } from "../store/chatStore";
import { MarkdownRenderer } from "../components/markdown/MarkdownRenderer";
import { Core } from "./Core";
import { Workspace } from "./Workspace";
import "./desktop.css";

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
  const launcher = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const motion = useRef<Animation | null>(null);
  const [tab, changeTab] = useState(""),
    [label, setLabel] = useState("Astra"),
    [chat, show] = useState(false);
  const tabRef = useRef("");
  const setTab = (next: string) => {
    const el = panel.current,
      button = launcher.current;
    const commit = () => {
      tabRef.current = next;
      changeTab(next);
    };
    const closing = tabRef.current === "Files" && !next;
    if (
      !el ||
      !button ||
      (!closing && next !== "Files") ||
      document.querySelector(".astra.still")
    ) {
      motion.current?.cancel();
      commit();
      return;
    }
    if (
      closing &&
      motion.current?.playState === "running" &&
      motion.current.playbackRate < 0
    )
      return;
    if (closing && motion.current) {
      const animation = motion.current;
      animation.onfinish = () => {
        commit();
        button.focus();
        animation.cancel();
        motion.current = null;
      };
      animation.reverse();
      return;
    }
    commit();
    requestAnimationFrame(() => {
      if (tabRef.current !== "Files") return;
      const b = button.getBoundingClientRect(),
        r = el.getBoundingClientRect();
      el.style.transformOrigin =
        b.left +
        b.width / 2 -
        r.left +
        "px " +
        (b.top + b.height / 2 - r.top) +
        "px";
      motion.current = el.animate(
        [
          {
            transform: "perspective(1300px) scale(.045,.035) rotateX(62deg)",
            opacity: 0,
            filter: "blur(12px)",
            borderRadius: "55%",
          },
          {
            transform:
              "perspective(1300px) scale(.72,.26) rotateX(36deg) skewX(-8deg)",
            opacity: 0.94,
            filter: "blur(4px)",
            borderRadius: "38% 8% 45% 12%",
            offset: 0.38,
          },
          {
            transform:
              "perspective(1300px) scale(1.015,.96) rotateX(-5deg) skewX(1deg)",
            filter: "blur(0px)",
            borderRadius: "24px 24px 12% 24px",
            offset: 0.77,
          },
          {
            transform: "perspective(1300px) scale(1) rotateX(0deg)",
            opacity: 1,
            filter: "blur(0px)",
            borderRadius: "24px",
          },
        ],
        { duration: 540, easing: "cubic-bezier(.25,.68,.35,1)", fill: "both" },
      );
      el.querySelector<HTMLButtonElement>("[title=Close]")?.focus();
    });
  };
  const [text, type] = useState(""),
    [paused, pause] = useState(
      () => matchMedia("(prefers-reduced-motion: reduce)").matches,
    );
  const [time, tick] = useState(new Date());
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
  const workspace = tab === "Files";
  return (
    <main
      className={"astra " + (chat ? "talk " : "") + (paused ? "still" : "")}
    >
      <header className={account ? "cloud-header" : ""}>
        <button
          className="brand"
          onClick={() => {
            show(false);
            setTab("");
          }}
        >
          <Orbit />
          ARTHA <small>OS</small>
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
            className="motion-control"
            title={paused ? "Play motion" : "Pause motion"}
            onClick={() => pause(!paused)}
          >
            {paused ? <Play /> : <Pause />}
          </button>
          <button
            ref={launcher}
            title="Open Artha OS"
            aria-label="Open Artha OS"
            aria-expanded={workspace}
            className="os-launch"
            onClick={() => setTab("Files")}
          >
            <Grid3X3 />
          </button>
          {account && (
            <button
              title="Cloud tasks"
              aria-label="Cloud tasks"
              onClick={() => setTab("Cloud tasks")}
            >
              <Cloud />
            </button>
          )}
          <button title="History" onClick={() => setTab("History")}>
            <History />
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
                        <Orbit /> ARTHA
                      </b>
                      {m.status === "streaming" ? (
                        <span className="thinking">
                          {m.content || "Thinking…"}
                        </span>
                      ) : (
                        <>
                          {m.metadata?.trace?.length > 0 && (
                            <details>
                              <summary>
                                Activity · {m.metadata?.trace.length} steps
                              </summary>
                              <pre>{m.metadata?.trace.join("\n")}</pre>
                            </details>
                          )}
                          <MarkdownRenderer content={m.content} />
                          {m.metadata?.sources?.length > 0 && (
                            <section className="evidence">
                              {m.metadata?.sources.map(
                                (
                                  source: {
                                    url: string;
                                    title: string;
                                    quote?: string;
                                  },
                                  index: number,
                                ) => (
                                  <details key={index}>
                                    <summary>
                                      [{index + 1}] {source.title}
                                    </summary>
                                    {source.quote && (
                                      <blockquote>{source.quote}</blockquote>
                                    )}
                                    <a
                                      href={source.url}
                                      rel="noopener noreferrer"
                                      target="_blank"
                                    >
                                      {source.url} ↗
                                    </a>
                                  </details>
                                ),
                              )}
                            </section>
                          )}
                        </>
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
            aria-label="Ask Artha"
            placeholder="Ask Artha to build, search or edit…"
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
              title="Always search the web"
              aria-pressed={isWebSearchActive}
              onClick={() => setWebSearchActive(!isWebSearchActive)}
            >
              <Globe />
              {isWebSearchActive ? "Web" : "Auto"}
            </button>
            <button
              type="button"
              onClick={settings}
              title={activeModel}
              style={{ minWidth: 0 }}
            >
              <span className="truncate" style={{ maxWidth: "34vw" }}>
                {activeModel.replace("openai/gpt-oss-", "GPT-OSS ")}
              </span>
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
        <section
          ref={panel}
          className={"os-window" + (workspace ? " explorer" : "")}
          role="dialog"
          aria-label={tab}
        >
          <div className="bar">
            <Orbit />
            <h2>{workspace ? "Artha OS" : tab}</h2>
            {workspace && <small>FILE EXPLORER</small>}
            <button title="Close" onClick={() => setTab("")}>
              <X />
            </button>
          </div>
          <div className="pane">
            <div hidden={!workspace}>
              <Workspace tab={tab} ask={ask} setLabel={setLabel} />
            </div>
            {tab === "Cloud tasks" && <CloudJobs />}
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
          </div>
        </section>
      </div>
    </main>
  );
}
