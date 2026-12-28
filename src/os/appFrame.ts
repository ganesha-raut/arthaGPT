import { account, cloudFetch, cloudRoot } from "../cloud";
import { read, textFile, type Root } from "./files";

// Serialized into a unique-origin sandbox. Never give project code the host storage or credentials.
function boot(data: Record<string, string>) {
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
}

function frame(html: string, data = {}) {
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
    '"><meta name="viewport" content="width=device-width,initial-scale=1"><style>button,[role=button],a,input{touch-action:manipulation}</style><script>(' +
    boot.toString() +
    ")(" +
    encode(data) +
    ")</script>";
  el.srcdoc =
    "<!doctype html>" + header + html.replace(/^\s*<!doctype html>/i, "");
  return el;
}

async function loadSource(root: Root, path: string) {
  if (root !== cloudRoot) return textFile(await read(root, path));
  const r = await cloudFetch(
    "/api/files/read?path=" + encodeURIComponent(path),
  );
  if (!r.ok) throw Error("Could not open " + path);
  if (Number(r.headers.get("Content-Length")) > 512000)
    throw Error("Preview entry too large");
  return r.text();
}
export async function appHtml(root: Root, path: string) {
  let html = await loadSource(root, path);
  const base = path.slice(0, path.lastIndexOf("/") + 1);
  // Resolve simple sibling assets without fetching external links or evaluating markup in the parent.
  for (const m of html.matchAll(
    /<(script|link)\b[^>]*?\b(?:src|href)=["'](?:\.\/)?([\w-]+\.(?:js|css))["'][^>]*>(?:\s*<\/script>)?/gi,
  )) {
    const source = await loadSource(root, base + m[2]);
    html = html.replace(m[0], () =>
      m[1].toLowerCase() === "script"
        ? "<script>" + source + "</script>"
        : "<style>" + source + "</style>",
    );
  }
  return html;
}
export async function openApp(root: Root, path: string) {
  if (document.querySelector("dialog.project-view[open]")) return;
  const key = JSON.stringify(["artha-app", account, root.name, path]);

  const modal = document.createElement("dialog");
  modal.className = "project-view";
  const close = document.createElement("button");
  close.textContent = "Close preview";
  close.onclick = () => modal.close();
  const title = document.createElement("strong");
  title.textContent = path;
  const bar = document.createElement("header");
  bar.append(title, close);
  const loading = document.createElement("p");
  loading.textContent = "Opening app…";
  loading.style.padding = "20px";
  modal.append(bar, loading);
  document.body.append(modal);
  modal.onclose = () => modal.remove();
  modal.showModal();
  const html = await appHtml(root, path).catch((error) => {
    modal.close();
    throw error;
  });
  if (!modal.open) return;
  const el = frame(html, JSON.parse(localStorage.getItem(key) || "{}"));
  loading.replaceWith(el);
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
}
