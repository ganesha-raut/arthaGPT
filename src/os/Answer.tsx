import { redact } from "./terminal";
import { useState } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Globe2,
  Orbit,
  Activity,
  CornerDownRight,
  AlertCircle,
} from "lucide-react";
import { MarkdownRenderer } from "../components/markdown/MarkdownRenderer";
import { copyAnswer, presentation } from "./answer";
import type { Evidence } from "./research";
import "./answer.css";

function domain(link: string) {
  try {
    const u = new URL(link);
    return /^https?:$/.test(u.protocol) && !u.username && !u.password
      ? u.hostname.replace(/^www\./, "")
      : "";
  } catch {
    return "";
  }
}
export function Answer({
  content,
  prompt,
  trace = [],
  sources = [],
  ask,
  compact = false,
  streaming = false,
}: {
  content: string;
  prompt?: string;
  trace?: string[];
  sources?: Evidence[];
  ask?: (s: string) => void;
  compact?: boolean;
  streaming?: boolean;
}) {
  const workPlan = trace.find((line) => line.startsWith("Plan · "))?.slice(7);
  const preview = trace
    .at(-1)
    ?.match(
      /^✓ (?:Saved|\d+ steps × 2 sizes) · (Projects\/[\w-]+\/index\.html)$/,
    )?.[1];
  const [active, select] = useState<number | null>(null);
  const [reportLabel, setReportLabel] = useState("Copy task report");
  const [copied, copy] = useState("");
  const { markdown, suggestions, question, unmatched } = presentation(
    content,
    sources,
  );
  const marathi = /[\u0900-\u097F]/.test(markdown);
  const [expanded, setExpanded] = useState(false);
  const more = sources.length > 3;
  const source = active === null ? undefined : sources[active];
  const choose = (n: number) => select(n === active ? null : n);
  return (
    <div className="artha-response">
      <div className="answer-head">
        {!compact && (
          <span className="answer-brand">
            <Orbit />
            ARTHA
          </span>
        )}
        {!!trace.length && (
          <details className="answer-log">
            <summary>
              <Activity /> Activity · {trace.length} <ChevronDown />
            </summary>
            <ol>
              {trace.map((line, i) => {
                const isErr = line.startsWith("×");
                const isTerm =
                  line.startsWith("$ ") ||
                  line.startsWith("✓ $ ") ||
                  line.startsWith("× $ ");
                return (
                  <li key={i} className={isErr ? "failed" : ""}>
                    {isTerm ? <code>{line}</code> : line}
                  </li>
                );
              })}
            </ol>
          </details>
        )}
        {!compact && !streaming && (
          <button
            className="answer-copy"
            aria-label="Copy answer"
            title="Copy answer with sources"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(
                  copyAnswer(content, sources),
                );
                copy("Copied");
              } catch {
                copy("Copy failed");
              }
              setTimeout(() => copy(""), 2200);
            }}
          >
            {copied === "Copied" ? <Check /> : <Copy />}
            {copied}
          </button>
        )}
      </div>
      {workPlan && !streaming && (
        <div className="work-plan">
          <strong>Thinking:</strong> {workPlan}
        </div>
      )}
      {!streaming && prompt && (
        <details className="task-report">
          <summary>Task report</summary>
          <p>
            Includes this prompt, activity and reply. Review before sharing.
          </p>
          <button
            onClick={async () => {
              const report = redact(
                [
                  "Prompt",
                  prompt,
                  "Activity",
                  trace.join("\n") || "No tools recorded",
                  "Response",
                  copyAnswer(content, sources),
                ].join("\n\n"),
              );
              try {
                await navigator.clipboard.writeText(report);
                setReportLabel("Copied");
              } catch {
                setReportLabel("Copy unavailable");
              }
              setTimeout(() => setReportLabel("Copy task report"), 2200);
            }}
          >
            {reportLabel}
          </button>
        </details>
      )}
      {sources.length > 0 && (
        <div className="answer-sources">
          <span>
            <Globe2 />
            {marathi ? "स्रोत" : "Sources"}
          </span>
          {sources.slice(0, expanded ? sources.length : 3).map((item, i) => (
            <button
              key={i}
              title={item.title}
              aria-pressed={active === i}
              onClick={() => choose(i)}
            >
              <span>{i + 1}</span>
              <span>{domain(item.url) || item.title}</span>
            </button>
          ))}
          {more && (
            <button onClick={() => setExpanded(!expanded)}>
              {expanded ? "−" : "+" + (sources.length - 3)}
            </button>
          )}
        </div>
      )}
      {source && (
        <div className="answer-excerpt">
          <strong>{source.title}</strong>
          {source.quote && <p>{source.quote}</p>}
          {domain(source.url) && (
            <a target="_blank" rel="noopener noreferrer" href={source.url}>
              {domain(source.url)} <ArrowUpRight />
            </a>
          )}
        </div>
      )}
      <MarkdownRenderer
        content={markdown}
        sourceLinks={sources.map((s) => (domain(s.url) ? s.url : ""))}
      />
      {preview && (
        <button
          className="answer-follow"
          onClick={async () => {
            try {
              await (await import("./agent")).previewProject(preview);
            } catch (e) {
              (await import("./approval")).notifyUser((e as Error).message);
            }
          }}
        >
          Open app <ArrowUpRight />
        </button>
      )}
      {unmatched && !streaming && (
        <div className="answer-warning">
          <AlertCircle />
          {marathi
            ? "काही संदर्भ वाचलेल्या पानांशी जुळले नाहीत. त्या दाव्यांची पडताळणी बाकी आहे."
            : "Some references did not match the pages read. Those claims remain unverified."}
        </div>
      )}
      {!streaming && ask && suggestions.length > 0 && question && (
        <h4 className="answer-question">{question}</h4>
      )}
      {!streaming &&
        ask &&
        suggestions.map((s, i) => (
          <button
            className="answer-follow"
            key={i}
            onClick={() => ask(s.query)}
          >
            <CornerDownRight />
            {s.label}
            <ArrowUpRight />
          </button>
        ))}
    </div>
  );
}
