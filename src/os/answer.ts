import type { Evidence, WebPage } from "./research.ts";

// Transform prose only. Keep source code, inline examples and Markdown links intact.
function prose(text: string, fn: (s: string) => string) {
  return text
    .split(
      /(^```[^\n]*\n[\s\S]*?(?:^```[ \t]*$|(?![\s\S]))|^~~~[^\n]*\n[\s\S]*?^~~~[ \t]*$|`+[^`\n]+`+)/gm,
    )
    .map((part, i) => (i % 2 ? part : fn(part)))
    .join("");
}
const markers =
  /(?<!!|\\)\[((?:S?\d+(?:\.\d+)*)(?:\s*[,،]\s*S?\d+(?:\.\d+)*)*)\](?![(:]|\[(?!S?\d+\]))/gi;

export function collectCitations(answer: string, pages: WebPage[]) {
  const refs = new Map<number, number>();
  let invalid = false;
  if (!pages.length) return { answer, sources: [] as Evidence[], invalid };
  const text = prose(answer, (part) =>
    part.replace(markers, (_, group: string) => {
      const ids = new Set<number>();
      for (const token of group.split(/\s*[,،]\s*/)) {
        const index = Number(token.slice(1));
        if (!/^S\d+$/i.test(token) || !pages[index - 1]) {
          invalid = true;
          continue;
        }
        if (!refs.has(index)) refs.set(index, refs.size + 1);
        ids.add(refs.get(index)!);
      }
      return Array.from(ids, (n) => "[" + n + "]").join(" ") || "〔?〕";
    }),
  );
  const sources = Array.from(refs.keys(), (index) => {
    const { url, title, text } = pages[index - 1];
    return { url, title, quote: text.slice(0, 420) };
  });
  return { answer: text, sources, invalid };
}

export function presentation(raw: string, sources: Evidence[] = []) {
  const suggestions: { label: string; query: string }[] = [];
  let question = "";
  let unmatched = false;
  function attr(attrs: string, key: string) {
    const match = new RegExp(
      "\\b" + key + "\\s*=\\s*([\"'])(.*?)\\1",
      "is",
    ).exec(attrs);
    return (match?.[2] || "")
      .trim()
      .replaceAll("&quot;", '"')
      .replaceAll("&amp;", "&");
  }
  const cleaned = prose(raw, (s) =>
    s
      .replace(/\\?<\/?ElicitationsGroup\b([^<>]*)>/gi, (_, attrs) => {
        question = attr(attrs, "message") || question;
        return "";
      })
      .replace(
        /\\?<(?:FollowUp|Elicitation)\b([^<>]*)>/gi,
        (_, attrs: string) => {
          const query = attr(attrs, "query"),
            label = attr(attrs, "label");
          if (query && query.length <= 1800 && suggestions.length < 6)
            suggestions.push({ query, label: label || query });
          return "";
        },
      )
      .replace(/\\?<(?:Image|img)\b([^<>]*)>/gi, (_, attrs) => {
        const src = attr(attrs, "src");
        if (!/^https:\/\/[^\s<>]+$/i.test(src)) return "";
        const label = (attr(attrs, "caption") || attr(attrs, "alt")).replace(
          /[\[\]\\\r\n]/g,
          " ",
        );
        return "![" + label + "](<" + src + ">)";
      })
      .replace(/!\[[^\]]*\]\(image_agent_tag_[^)]*\)/gi, "")
      .replace(
        /\\?<\/?(?:Image|img|FollowUp|ElicitationsGroup|Elicitation)\b[^<>]*$/gi,
        "",
      )
      .replace(
        /\[([^\]\n]+)\]\\?\(\[(?:\*\*)?https?:\/\/[^\]\n]+\]\((https:\/\/[^\s()]+)\)\s*([^\]]*)\]/gi,
        (_, title, url, desc) =>
          badVideo(url)
            ? title + " — व्हिडिओ लिंक अपूर्ण आहे."
            : "[" + title + "](" + url + ")\n\n" + desc,
      )
      .replace(/\*\*([^*\n]+?)\s+\*\*/g, "**$1**")
      .replace(/^\s*(?:svg)+\s*$/gm, ""),
  ).trim();
  const markdown = prose(cleaned, (s) =>
    s
      .replace(markers, (original, group: string) => {
        if (!sources.length && !/^S\d/i.test(group)) return original;
        return group
          .split(/\s*[,،]\s*/)
          .map((key) => {
            // Legacy S-IDs refer to retrieval order, which older messages didn't save.
            const n = Number(key);
            if (!/^\d+$/.test(key) || !sources[n - 1]) {
              unmatched = true;
              return "";
            }
            return "[" + n + "](#artha-source-" + n + ")";
          })
          .join("");
      })
      .replaceAll("〔?〕", ""),
  );
  return {
    markdown,
    question,
    suggestions,
    unmatched: unmatched || cleaned.includes("〔?〕"),
  };
}
export function copyAnswer(raw: string, sources: Evidence[] = []) {
  const result = presentation(raw, sources);
  return [
    result.markdown.replace(/\[(\d+)\]\(#artha-source-\d+\)/g, "[$1]"),
    result.unmatched ? "Some references could not be matched." : "",
    sources.map((s, i) => "[" + (i + 1) + "] " + s.url).join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function badVideo(href: string) {
  try {
    const u = new URL(href);
    const host = u.hostname.replace(/^(www|m)\./, "");
    const id =
      host === "youtu.be"
        ? u.pathname.slice(1)
        : host === "youtube.com" && u.pathname === "/watch"
          ? u.searchParams.get("v") || ""
          : null;
    return id !== null && !/^[\w-]{11}$/.test(id);
  } catch {
    return false;
  }
}
