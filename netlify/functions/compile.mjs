// Only parse user JSX. Bundle the installed React runtime with a fixed entry.
// No project configuration, lifecycle scripts, filesystem imports or user code run on this host.
import { build } from "esbuild";
import { createRequire } from "node:module";
const resolve = createRequire(import.meta.url).resolve;
export const entry =
  'import React from "react";import {createRoot} from "react-dom/client";import App from "./App.jsx";createRoot(document.getElementById("root")).render(<App/>);';
export async function compile(source) {
  if (typeof source !== "string" || !source.trim() || source.length > 80000)
    throw Error("Expected App.jsx up to 80k characters");
  const result = await build({
    stdin: { contents: entry, loader: "jsx", resolveDir: process.cwd() },
    plugins: [
      {
        name: "project",
        setup(b) {
          b.onResolve({ filter: /^\.\/App\.jsx$/ }, (args) =>
            args.namespace === "project"
              ? { errors: [{ text: "Recursive import" }] }
              : { path: "App.jsx", namespace: "project" },
          );
          b.onLoad({ filter: /.*/, namespace: "project" }, () => ({
            contents: source,
            loader: "jsx",
          }));
          b.onResolve({ filter: /.*/, namespace: "project" }, ({ path }) =>
            ["react", "react/jsx-runtime"].includes(path)
              ? { path: resolve(path) }
              : {
                  errors: [
                    { text: "Only react imports are available in App.jsx" },
                  ],
                },
          );
        },
      },
    ],
    jsx: "automatic",
    bundle: true,
    write: false,
    minify: true,
    logLevel: "silent",
    platform: "browser",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  return result.outputFiles[0].text;
}
export default async function handler(req) {
  try {
    return Response.json({ js: await compile((await req.json()).source) });
  } catch (e) {
    return Response.json(
      { error: e.errors?.[0]?.text || "JSX build failed" },
      { status: 422 },
    );
  }
}
