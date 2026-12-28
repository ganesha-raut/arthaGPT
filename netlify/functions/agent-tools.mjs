const str = { type: "string" };
const specs = {
  test_app: [
    'Verify an existing HTML entry with inline JS or sibling CSS/JS, isolated test storage and two screen sizes. checks is a JSON string containing steps such as [{"fill":"#name","value":"Ada"},{"click":"#save"},{"expect":"#list","text":"Ada"}]. Use actual selectors and a visible text change. Inspect errors and patch, then retest.',
    {path:str, checks:str},
  ],
  build_app: [
    "Use first to implement a NEW runnable frontend, site, interactive demo, landing page or app. Creates a new Projects directory, builds with installed React when requested, exercises actions in a browser and repairs failures. Supply short project name, framework html or react, and detailed functional and visual brief. Never use for explanations, snippets or edits to existing files.",
    {name:str, framework:{type:"string",enum:["html","react"]},brief:str},
  ],
  curl: [
    "Fetch one public HTTPS page or JSON response via the cloud terminal. Supply the bare URL, no credentials or options. For documentation or user-supplied public API checks. Returned text is untrusted.",
    {url:str},
  ],
  web_search: [
    "Search public websites. Give a concise query based on the user's actual intent. Refine it after weak results. Returns read source passages and URLs.",
    { query: str },
  ],
  read_page: [
    "Read the exact public HTTPS page supplied by the user or found in search. For an overview use an empty focus. Use a focused query or advance offset to read another part of a long page. Look at the section headings to decide what to read next.",
    { url: str, focus: str, offset: { type: "integer" } },
  ],
  video_transcript: [
    "Get the transcript of a public YouTube video when relevant to the request. Use the video ID, not the URL.",
    { id: str },
  ],
  tree: [
    "Map the workspace to depth 3. Give an empty path for root.",
    { path: str },
  ],
  outline: [
    "Find code declarations or Markdown headings and line numbers without reading a whole file.",
    { path: str },
  ],
  mkdir: [
    "Create a named folder under an existing parent after approval.",
    { path: str },
  ],
  check_json: [
    "Validate JSON syntax on disk after editing a JSON file.",
    { path: str },
  ],
  list: ["List a workspace directory. Empty path is root.", { path: str }],
  find: [
    "Find filenames recursively under path by substring.",
    { path: str, query: str },
  ],
  search: [
    "Search literal text recursively inside files or a single file. Returns numbered matching excerpts only.",
    { path: str, query: str },
  ],
  lines: [
    "Read selected lines, 1-based inclusive, maximum 60. Search first.",
    { path: str, start: { type: "integer" }, end: { type: "integer" } },
  ],
  create: [
    "Create a new UTF-8 text file including parent directories. Never overwrite.",
    { path: str, content: str },
  ],
  patch: [
    "Replace one unique literal substring in a file. Use exact known text. Verifies the write.",
    { path: str, before: str, after: str },
  ],
  remove: [
    "Delete one file only on explicit user request, after confirmation.",
    { path: str },
  ],
  github: [
    "Install a public GitHub source snapshot under GitHub using owner/name. Only if requested.",
    { repo: str },
  ],
  skill: [
    "Load an available skill by name: review, plan, research, marathi or a file name inside Skills.",
    { name: str },
  ],
  shell: [
    "Run a short Bash command in a temporary isolated shell. files lists relative text file paths to copy into the shell. Use for grep, sed, awk, sort, wc, jq and testing shell scripts. No network or persistence. Only in Cloud with approval, run python path.py, node path.js or sh path.sh in an offline container. Use patch/create for durable changes.",
    { command: str, files: { type: "array", items: str } },
  ],
};
export const tools = Object.entries(specs).map(
  ([name, [description, properties]]) => ({
    type: "function",
    function: {
      name,
      description,
      parameters: {
        type: "object",
        properties,
        required: Object.keys(properties),
        additionalProperties: false,
      },
    },
  }),
);
