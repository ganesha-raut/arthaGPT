export async function readCompletion(response: Response, report: (text: string) => Promise<unknown>) {
  if (!response.headers.get("content-type")?.includes("text/event-stream")) return response.json();
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "", text = "", lastUpdate = 0, finished = false;
  try {
    while (!finished) {
      const {value, done} = await reader.read();
      pending += value ?? "";
      const lines = pending.split(/\r?\n/);
      pending = done ? "" : lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data) continue;
        if (data === "[DONE]") { finished = true; break; }
        const event = JSON.parse(data);
        if (event.error) throw Error("Provider stream failed");
        const choice = event.choices?.[0];
        text += choice?.delta?.content || "";
        if (choice?.finish_reason === "length") throw Error("Provider response limit reached");
        if (choice?.finish_reason === "stop") finished = true;
      }
      if (Date.now() - lastUpdate > 100 && text.trim().length > 10) {
        await report(text);
        lastUpdate = Date.now();
      }
      if (done) break;
    }
  } finally { await reader.cancel(); }
  if (!finished) throw Error("Provider stream interrupted");
  return {choices:[{message:{content:text}}]};
}
