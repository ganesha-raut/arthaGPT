import { tools } from "./agent-tools.mjs";
export async function complete(input, key) {
  if (!key)
    return { status: 503, body: '{"error":"Missing Groq configuration"}' };
  if (!Array.isArray(input?.messages) || !input.messages.length)
    return { status: 400, body: '{"error":"Messages required"}' };
  const small = input.model === "openai/gpt-oss-20b";
  const send = (structured, useSmall = small) =>
    fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: useSmall ? "openai/gpt-oss-20b" : "openai/gpt-oss-120b",
        messages: input.messages,
        ...(input.agent === true
          ? {
              tools,
              tool_choice: input.requireTool === true ? "required" : "auto",
              parallel_tool_calls: false,
            }
          : {}),
        temperature: input.review ? 0.1 : (input.temperature ?? 0.45),
        ...(structured ? { response_format: { type: "json_object" } } : {}),
        reasoning_effort: input.deep && !input.agent && !useSmall ? "high" : "medium",
        reasoning_format: "hidden",
        max_completion_tokens: input.review
          ? 1500
          : input.agent
            ? 1600
            : [250, 600].includes(input.max_tokens)
              ? 1024
              : 4096,
      }),
    });
  let response = await send(input.review === true);
  if (input.review === true && response.status === 400) {
    await response.body?.cancel();
    response = await send(false);
  }
  if (input.fallbackOnLimit === true && !small && response.status === 429) {
    await response.body?.cancel();
    response = await send(false, true);
  }
  return {
    status: response.status,
    body: response.ok
      ? await response.text()
      : JSON.stringify({ error: "Groq status " + response.status }),
  };
}

export default async function handler(request) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const { status, body } = await complete(
    await request.json(),
    process.env.GROQ_API_KEY,
  );
  return new Response(body, {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
