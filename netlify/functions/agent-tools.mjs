const str = { type: "string" };
const specs = {
  build_app: [
    "Use first to implement a NEW runnable frontend, site, interactive demo, landing page or app. Creates a new Projects directory, builds with installed React when requested, checks syntax without simulating clicks. Supply short project name, framework html or react, and detailed functional and visual brief. Never use for explanations, snippets or edits to existing files.",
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
  read_file: [
    "Read up to 250 lines from a UTF-8 file starting at offset (1-based). Use for inspecting code before patching.",
    { path: str, offset: { type: "integer" }, limit: { type: "integer" } },
  ],
  glob: [
    "Find workspace files matching a glob pattern (e.g. '**/*.ts', 'src/**/*.tsx', '*.json').",
    { path: str, pattern: str },
  ],
  grep: [
    "Search text or regex inside workspace files with optional glob filter and caseInsensitive flag.",
    {
      path: str,
      pattern: str,
      glob: str,
      caseInsensitive: { type: "boolean" },
    },
  ],
  todo_write: [
    "Create or update the live step-by-step task checklist for multi-step work.",
    {
      todos: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: str,
            content: str,
            status: {
              type: "string",
              enum: ["pending", "in_progress", "completed"],
            },
          },
          required: ["id", "content", "status"],
          additionalProperties: false,
        },
      },
    },
  ],
  ask_user: [
    "Ask the user a short clarifying question when requirements or choices are ambiguous.",
    { question: str },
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
  list_skills: [
    "List all available built-in and workspace SKILL.md skills with their descriptions.",
    {},
  ],
  skill: [
    "Load an available skill by name (e.g. systematic-debugging, code-review, feature-plan, test-and-verify, research, marathi, or a workspace skill).",
    { name: str },
  ],
  shell: [
    "Run a short Bash command in a temporary isolated shell. files lists relative text file paths to copy into the shell. Use for grep, sed, awk, sort, wc, jq and testing shell scripts. No network or persistence. Only in Cloud with approval, run python path.py, node path.js or sh path.sh in an offline container. Use patch/create for durable changes.",
    { command: str, files: { type: "array", items: str } },
  ],
  start_task: [
    "Start a persistent Cloud terminal process or background server (e.g. pip/npm install, python script, or dev server). Supports multiple concurrent terminals.",
    {
      command: str,
      isDaemon: { type: "boolean" },
    },
  ],
  manage_task: [
    "List, inspect logs, send stdin input, or kill running Cloud terminal tasks and background servers.",
    {
      action: { type: "string", enum: ["list", "status", "send_input", "kill"] },
      taskId: str,
      input: str,
    },
  ],
  python_search: [
    "Search the web using Python (DuckDuckGo HTML) and return clean titles, URLs, and snippets.",
    { query: str, maxResults: { type: "integer" } },
  ],
  python_scrape: [
    "Scrape a public HTTPS webpage using Python and extract clean text, headings, and links.",
    { url: str, selector: str },
  ],
  spawn_subagent: [
    "Delegate a focused sub-task (e.g. researcher, reviewer, coder, tester) to an isolated subagent and return its concise findings.",
    { role: str, task: str },
  ],
  skill_manage: [
    "Create, update, or delete a reusable workspace skill in Skills/<name>/SKILL.md (Hermes self-improving learning loop).",
    {
      action: { type: "string", enum: ["create", "patch", "delete"] },
      name: str,
      description: str,
      instructions: str,
    },
  ],
  memory_save: [
    "Save a durable fact, user preference, or project convention to persistent Cloud memory across sessions.",
    { category: str, key: str, value: str },
  ],
  memory_recall: [
    "Recall relevant persistent facts and conventions from Cloud memory.",
    { query: str },
  ],
  tool_manage: [
    "Create, update, list, or delete custom reusable tools in the Artha OS Tools/ directory (Tools/<name>.json + script).",
    {
      action: { type: "string", enum: ["create", "patch", "list", "delete"] },
      name: str,
      description: str,
      runtime: { type: "string", enum: ["python", "node"] },
      code: str,
    },
  ],
  run_custom_tool: [
    "Execute a saved custom tool from Artha OS Tools/<name> with optional JSON arguments.",
    { name: str, argsJson: str },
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
