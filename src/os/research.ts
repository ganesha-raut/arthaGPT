import { aiFetch } from "../cloud.ts";
export type Evidence = { title: string; url: string; quote: string };
export type WebPage = {
  title: string;
  url: string;
  text: string;
  headings?: string[];
  nextOffset?: number | null;
};

export function normalizeLink(raw: string) {
  const clean = raw
    .trim()
    .replace(/^\[[^\]]*\]\((https?:\/\/[^\s]+)\)$/i, "$1")
    .replace(/[\u200b-\u200d\u2060\ufeff]/gu, "")
    .split("\uFFFD")[0]
    .replace(/(?:%EF%BF%BD)+$/gi, "")
    .replace(/[.,;!?।]+$/, "");
  const url = new URL(clean);
  if (url.protocol !== "https:" || url.username || url.password)
    throw Error("Use a public HTTPS link without credentials");
  return url.href;
}

export async function browseWeb(
  input: { query: string; urls: string[]; offset?: number; transport?: string },
  signal: AbortSignal,
) {
  if (
    /gsk_|sk_live_|\bsk-[\w-]{12}|gh[pousr]_|github_pat_|bearer\s+\S+|[\w.+-]+@[\w.-]+\.[a-z]{2,}|[?&](?:token|password|api_key|access_token)=/i.test(
      [input.query, ...input.urls].join(" "),
    )
  ) {
    throw Error("Remove private information from the web request.");
  }
  const response = await aiFetch("/.netlify/functions/web-search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal,
  });
  if (!response.ok) throw Error("Website tool HTTP " + response.status);
  return (await response.json()) as {
    transport?: string;
    sources: WebPage[];
    review?: string;
    failures?: { host: string; reason: string }[];
  };
}
