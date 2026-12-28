import { account } from "../cloud";
import { read, textFile, type Root } from "./files";

export type Step = {
  fill?: string;
  value?: string;
  click?: string;
  expect?: string;
  absent?: string;
  text?: string;
};

// Serialized into a unique-origin sandbox. Never give project code the host storage or credentials.
function boot(data: Record<string, string>, steps: Step[]) {
  const state = new Map(Object.entries(data));
  function sync() {
    parent.postMessage(
      { snapshot: JSON.stringify(Object.fromEntries(state)) },
      "*",
    );
  }
  Object.defineProperty(window, "localStorage", {
    value: {
      get length() {
        return state.size;
      },
      key: (i: number) => [...state.keys()][i] ?? null,
      getItem: (k: string) => state.get(String(k)) ?? null,
      setItem(k: string, v: string) {
        state.set(String(k), String(v));
        sync();
      },
      removeItem(k: string) {
        state.delete(String(k));
        sync();
      },
      clear() {
        state.clear();
        sync();
      },
    },
  });
  const result = (error: string) =>
    parent.postMessage({ testResult: error }, "*");
  window.addEventListener("error", (e) =>
    result((e.message || "Runtime error") + " at line " + e.lineno),
  );
  window.addEventListener("unhandledrejection", (e) =>
    result(String(e.reason)),
  );
  const wait = () => new Promise((r) => setTimeout(r, 180));
  if (steps.length)
    window.addEventListener("load", async () => {
      try {
        await wait();
        const layout = () => {
          if (!document.body.innerText.trim()) throw Error("Blank page");
          if (document.documentElement.scrollWidth > innerWidth + 3)
            throw Error("Horizontal overflow at " + innerWidth + "px");
        };
        layout();
        let clicked = false,
          changed = false,
          checked = false;
        for (const step of steps) {
          const selector =
            step.fill || step.click || step.expect || step.absent;
          if (!selector) throw Error("Unknown test step");
          const el = document.querySelector<HTMLElement>(selector);
          if (
            !el ||
            !el.getClientRects().length ||
            getComputedStyle(el).visibility === "hidden"
          )
            throw Error("Missing or hidden " + selector);
          if (step.fill) {
            const setter = Object.getOwnPropertyDescriptor(
              Object.getPrototypeOf(el),
              "value",
            )?.set;
            if (!setter) throw Error("Cannot fill " + selector);
            setter.call(el, step.value ?? "");
            for (const event of ["input", "change"])
              el.dispatchEvent(new Event(event, { bubbles: true }));
            await wait();
          } else if (step.click) {
            if (
              el.matches(":disabled") ||
              getComputedStyle(el).pointerEvents === "none"
            )
              throw Error("Disabled " + selector);
            const before = document.body.innerText;
            el.click();
            clicked = true;
            await wait();
            changed ||= before !== document.body.innerText;
          } else {
            if (
              !step.text ||
              el.innerText.includes(step.text) !== !!step.expect
            )
              throw Error("Assertion failed " + JSON.stringify(step));
            if (clicked && step.expect && changed) checked = true;
          }
          layout();
        }
        if (!checked)
          throw Error(
            "Test must click an action, change visible content and verify the new text",
          );
        result("");
      } catch (e) {
        result(String(e));
      }
    });
}

function frame(html: string, steps: Step[], data = {}) {
  const el = document.createElement("iframe");
  el.sandbox.add("allow-scripts", "allow-forms");
  el.referrerPolicy = "no-referrer";
  el.title = "Project preview";
  const encode = (value: unknown) =>
    JSON.stringify(value).replaceAll("<", "\\u003c");
  const policy =
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none';";
  const header =
    '<meta http-equiv="Content-Security-Policy" content="' +
    policy +
    '"><script>(' +
    boot.toString() +
    ")(" +
    encode(data) +
    "," +
    encode(steps) +
    ")</script>";
  el.srcdoc =
    "<!doctype html>" + header + html.replace(/^\s*<!doctype html>/i, "");
  return el;
}

export function testApp(
  html: string,
  steps: Step[],
  width: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const el = frame(html, steps);
    el.style.cssText =
      "position:fixed;top:0;left:-5000px;width:" +
      width +
      "px;height:840px;border:0;pointer-events:none";
    el.tabIndex = -1;
    const finish = (error: string) => {
      clearTimeout(timer);
      window.removeEventListener("message", receive);
      signal.removeEventListener("abort", stop);
      el.remove();
      if (error) reject(Error(error.slice(0, 450)));
      else resolve();
    };
    const stop = () => finish("Test cancelled");
    function receive(e: MessageEvent) {
      if (
        e.source === el.contentWindow &&
        typeof e.data?.testResult === "string"
      )
        finish(e.data.testResult);
    }
    const timer = setTimeout(() => finish("Browser check timeout"), 30000);
    signal.addEventListener("abort", stop, { once: true });
    window.addEventListener("message", receive);
    document.body.append(el);
  });
}

export async function appHtml(root: Root, path: string) {
  let html = await textFile(await read(root, path));
  const base = path.slice(0, path.lastIndexOf("/") + 1);
  // Resolve simple sibling assets without fetching external links or evaluating markup in the parent.
  for (const m of html.matchAll(
    /<(script|link)\b[^>]*?\b(?:src|href)=["'](?:\.\/)?([\w-]+\.(?:js|css))["'][^>]*>(?:\s*<\/script>)?/gi,
  )) {
    const source = await textFile(await read(root, base + m[2]));
    html = html.replace(m[0], () =>
      m[1].toLowerCase() === "script"
        ? "<script>" + source + "</script>"
        : "<style>" + source + "</style>",
    );
  }
  return html;
}
export async function openApp(root: Root, path: string) {
  const html = await appHtml(root, path);
  const key = JSON.stringify(["artha-app", account, root.name, path]);
  const el = frame(html, [], JSON.parse(localStorage.getItem(key) || "{}"));
  const modal = document.createElement("dialog");
  modal.className = "project-view";
  const close = document.createElement("button");
  close.textContent = "Close preview";
  close.onclick = () => modal.close();
  const title = document.createElement("strong");
  title.textContent = path;
  const bar = document.createElement("header");
  bar.append(title, close);
  modal.append(bar, el);
  function receive(e: MessageEvent) {
    if (e.source !== el.contentWindow || typeof e.data?.snapshot !== "string")
      return;
    try {
      const parsed = JSON.parse(e.data.snapshot);
      if (
        e.data.snapshot.length > 250000 ||
        !parsed ||
        typeof parsed !== "object"
      )
        throw Error();
      localStorage.setItem(key, e.data.snapshot);
    } catch {
      title.textContent = "Unable to save preview data";
    }
  }
  window.addEventListener("message", receive);
  modal.onclose = () => {
    window.removeEventListener("message", receive);
    modal.remove();
  };
  document.body.append(modal);
  modal.showModal();
}
