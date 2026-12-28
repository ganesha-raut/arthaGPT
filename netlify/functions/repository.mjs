// Fixed upstream and path. Never forward tokens, cookies or arbitrary URLs.
export async function archive(repo) {
  if (!/^[a-z0-9-]{1,39}\/[a-z0-9_][a-z0-9_.-]{0,99}$/i.test(repo))
    return new Response("Use owner/repo", { status: 400 });
  const r = await fetch("https://codeload.github.com/" + repo + "/zip/HEAD", {
    redirect: "error",
    signal: AbortSignal.timeout(18000),
  });
  if (!r.ok)
    return new Response(r.status === 404 ? "Repository private, missing or empty" : "GitHub download failed", { status: r.status >= 400 ? r.status : 502 });
  const chunks = [];
  let bytes = 0;
  for await (const chunk of r.body) {
    bytes += chunk.length;
    if (bytes > 24_000_000)
      return new Response("Archive exceeds 24 MB.", {
        status: 413,
      });
    chunks.push(chunk);
  }
  return new Response(new Blob(chunks), {
    headers: { "Content-Type": "application/zip" },
  });
}
export default async function handler(request) {
  try {
    return await archive(new URL(request.url).searchParams.get("repo") || "");
  } catch {
    return new Response("GitHub unavailable. Import a ZIP instead.", {
      status: 502,
    });
  }
}
