import { aiFetch, cloudFetch, cloudRoot, saveCloudFile } from "../cloud";
import { read, textFile, write, folder, type Root } from "./files";
import { readCompletion } from "./provider";
import { projectPrompt } from "./projectPrompt";
import { testApp, type Step } from "./appFrame";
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
  progress: (line: string) => Promise<unknown>,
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
        " and run isolated browser tests? No existing files will be overwritten.",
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
    steps: Step[] = [],
    failure = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    await progress(
      attempt
        ? "Repair " + attempt + " · " + failure
        : "Designing layout and implementing interactions",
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
    const draft = String(
      (await readCompletion(response, async () => {})).choices[0].message
        .content,
    );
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
      const checks = JSON.parse(
        blocks.find((b) => b[1] === "json")?.[2] || "[]",
      );
      if (!Array.isArray(checks) || !checks.length || checks.length > 24)
        throw Error("Missing browser test or too many steps");
      source = code;
      steps = checks;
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
      for (const width of [390, 1280]) {
        await progress(
          "Browser · " + width + "px · testing " + steps.length + " steps",
        );
        await testApp(html, steps, width, signal);
      }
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
            "Fix this browser/build failure and return both complete blocks. Keep the requested workflow. Diagnostic: " +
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
  if (steps.length) files["checks.json"] = JSON.stringify(steps, null, 2);
  if (!source) throw Error(failure || "No source returned");
  if (react && js && root === cloudRoot) files["bundle.js"] = js;
  await progress("Saving and reading back " + dir);
  if (root === cloudRoot) await folder(root, dir, true);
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
  const script = files["bundle.js"]
    ? "bundle.js"
    : files["syntax-check.js"]
      ? "syntax-check.js"
      : "";
  if (!failure && script) {
    const path = dir + "/" + script;
    await progress("Terminal · node --check " + path);
    const r = await cloudFetch("/api/terminal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        command: "node --check " + path,
        files: [path],
        approved: false,
      }),
      signal,
    });
    if (!r.ok || (await r.json()).exitCode !== 0)
      failure = "Cloud node --check failed";
  }
  return {
    dir,
    framework: react ? "React 18" : "HTML",
    files: Object.keys(files),
    steps: steps.length,
    error: failure,
    terminal: !!script,
  };
}
