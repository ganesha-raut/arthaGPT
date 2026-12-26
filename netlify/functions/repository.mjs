// Fixed upstream and path. Never forward tokens, cookies or arbitrary URLs.
export async function archive(repo) {
  if (!/^[a-z0-9-]{1,39}\/[a-z0-9_][a-z0-9_.-]{0,99}$/i.test(repo))
    return new Response("Use owner/repo", { status: 400 });
  const r = await fetch("https://codeload.github.com/" + repo + "/zip/HEAD", {
    redirect: "error",
    signal: AbortSignal.timeout(18000),
  });
  if (!r.ok)
    return new Response("Public repository unavailable", { status: 404 });
  const chunks = [];
  let bytes = 0;
  for await (const chunk of r.body) {
    bytes += chunk.length;
    if (bytes > 4_000_000)
      return new Response("Archive exceeds 4 MB. Import a ZIP instead.", {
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
