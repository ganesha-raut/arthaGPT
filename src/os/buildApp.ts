import { aiFetch, cloudFetch, cloudRoot, saveCloudFile } from "../cloud";
import { read, textFile, write, folder, type Root } from "./files";
import { readCompletion } from "./provider";
import { projectPrompt } from "./projectPrompt";

import { approve } from "./approval";

const prefix =
  '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Project</title></head><body><div id="root"></div><script>';
const suffix = "</script></body></html>";
async function compile(source: string, signal: AbortSignal) {
  const response = await aiFetch("/.netlify/functions/compile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source }),
    signal,
  });
  const result = await response.json();
  if (!response.ok || !result.js)
    throw Error(result.error || "React compiler unavailable");
  return result.js as string;
}

export async function buildApp(
  root: Root,
  args: { name: string; framework: string; brief: string },
  task: string,
  model: string,
  signal: AbortSignal,
  progress: (line: string, transient?: boolean) => Promise<unknown>,
  verifyScript: (path: string) => Promise<boolean>,
) {
  const react = /react/i.test(args.framework);
  const name =
    String(args.name || "App")
      .replace(/[^a-z0-9_-]/gi, "")
      .slice(0, 45) || "App";
  const dir = "Projects/" + name + "-" + crypto.randomUUID().slice(0, 6);
  if (
    !(await approve(
      "Create " +
        (react ? "React" : "HTML") +
        " app in " +
        root.name +
        "/" +
        dir +
        "? The source will be saved without running it. No existing files will be overwritten.",
      signal,
    ))
  )
    throw Error("Declined");
  const messages = [
    { role: "system", content: projectPrompt(react) },
    {
      role: "user",
      content:
        task + "\nProject requirements: " + String(args.brief).slice(0, 2400),
    },
  ];
  let source = "",
    html = "",
    js = "",
    failure = "";
  const start = performance.now();
  let phase = start;
  const timed = async (line: string) => {
    const now = performance.now();
    await progress(line + " · " + ((now - phase) / 1000).toFixed(1) + "s");
    phase = now;
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    await progress(
      attempt
        ? "Repair " + attempt + " · " + failure
        : "Writing " + (react ? "App.jsx" : "index.html") + " · server request",
    );
    const response = await aiFetch("/.netlify/functions/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages,
        project: true,
        stream: true,
        temperature: attempt ? 0.15 : 0.45,
      }),
      signal,
    });
    if (!response.ok)
      throw Error("Implementation provider HTTP " + response.status);
    let last = 0;
    const draft = String(
      (
        await readCompletion(response, async (partial) => {
          if (performance.now() - last < 1200) return;
          last = performance.now();
          await progress(
            "Writing code · " + partial.length.toLocaleString() + " characters",
            true,
          );
        })
      ).choices[0].message.content,
    );
    await timed("✓ Source received");
    try {
      const blocks = Array.from(
        draft.matchAll(/^```([\w-]+)[ \t]*\r?\n([\s\S]*?)^```[ \t]*$/gm),
      );
      const code = blocks.find((b) =>
        react
          ? /^(jsx|js|javascript|react)$/i.test(b[1])
          : /^html$/i.test(b[1]),
      )?.[2];
      if (!code) throw Error("Missing complete source block");
      source = code;
      html = "";
      js = "";
      await progress(
        react
          ? "Compiling App.jsx with installed React and esbuild"
          : "Preparing standalone HTML",
      );
      js = react ? await compile(source, signal) : "";
      html = react
        ? prefix + js.replace(/<\/script/gi, "<\\/script") + suffix
        : source;
      await timed(react ? "✓ React compiled" : "✓ HTML prepared");
      failure = "";
      break;
    } catch (e) {
      signal.throwIfAborted();
      failure = (e as Error).message.slice(0, 400);
      messages.splice(
        2,
        messages.length,
        { role: "assistant", content: draft.slice(0, 85000) },
        {
          role: "user",
          content:
            "Fix this build error and return the complete corrected source in one fenced block. Diagnostic: " +
            failure,
        },
      );
    }
  }
  const files: Record<string, string> = {};
  if (source && react) {
    files["App.jsx"] = source;
    files["main.jsx"] =
      'import React from "react";import {createRoot} from "react-dom/client";import App from "./App.jsx";createRoot(document.getElementById("root")).render(<App/>);';
    files["package.json"] = JSON.stringify(
      {
        private: true,
        scripts: { build: "node build.mjs" },
        dependencies: { react: "18.3.1", "react-dom": "18.3.1" },
        devDependencies: { esbuild: "0.21.5" },
      },
      null,
      2,
    );
    files["build.mjs"] =
      'import {build} from "esbuild";import {writeFileSync} from "node:fs";const {outputFiles}=await build({entryPoints:["main.jsx"],jsx:"automatic",bundle:true,minify:true,write:false});writeFileSync("index.html",' +
      JSON.stringify(prefix) +
      " + outputFiles[0].text + " +
      JSON.stringify(suffix) +
      ");";
  }
  if (html) files["index.html"] = html;
  if (!react && root === cloudRoot && html) {
    const scripts = Array.from(
      html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi),
      (m) => m[1],
    );
    if (scripts.length) files["syntax-check.js"] = scripts.join("\n;\n");
  }

  if (!source) throw Error(failure || "No source returned");
  if (react && js && root === cloudRoot) files["bundle.js"] = js;
  await progress("Saving and reading back " + dir);
  let saved = false;
  if (root === cloudRoot) {
    const result = await cloudFetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dir, files }),
      signal,
    });
    if (result.status === 501) await folder(root, dir, true);
    else {
      if (!result.ok)
        throw Error(
          (await result.json().catch(() => ({}))).detail ||
            "Project save failed " + result.status,
        );
      const receipt = await result.json();
      if (!receipt.verified || receipt.count !== Object.keys(files).length)
        throw Error("Project verification failed");
      saved = true;
    }
  }
  if (!saved)
    for (const [file, content] of Object.entries(files)) {
      signal.throwIfAborted();
      const path = dir + "/" + file;
      if (root === cloudRoot) {
        await saveCloudFile(path, content);
        const r = await cloudFetch(
          "/api/files/read?path=" + encodeURIComponent(path),
          { signal },
        );
        if (!r.ok || (await r.text()) !== content)
          throw Error("Readback failed " + path);
      } else {
        await write(root, path, content);
        if ((await textFile(await read(root, path))) !== content)
          throw Error("Readback failed " + path);
      }
    }
  await timed("✓ Read back " + Object.keys(files).join(", "));
  const script = files["bundle.js"]
    ? "bundle.js"
    : files["syntax-check.js"]
      ? "syntax-check.js"
      : "";
  if (!failure && script) {
    const path = dir + "/" + script;
    if (!(await verifyScript(path))) failure = "Cloud node --check failed";
  }
  return {
    dir,
    framework: react ? "React 18" : "HTML",
    files: Object.keys(files),

    error: failure,
    terminal: !!script,
  };
}
