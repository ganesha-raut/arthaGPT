const str = { type: "string" };
const specs = {
  web_search: [
    "Look up externally verifiable facts, research, news, changing information and source requests using the current public question. Never use for personal data or local files.",
    {},
  ],
  read_page: [
    "Read and extract information from public HTTPS URLs in the current user question.",
    {},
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
    "Run a short Bash command in a temporary isolated shell. files lists relative text file paths to copy into the shell. Use for grep, sed, awk, sort, wc, jq and testing shell scripts. No network, node or persistence. Use patch/create for durable changes.",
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
