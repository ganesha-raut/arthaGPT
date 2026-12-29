import { list, read, textFile, type Root } from "./files";

export interface SkillMeta {
  name: string;
  description: string;
  source: "builtin" | "workspace";
  path?: string;
}

export interface SkillDoc extends SkillMeta {
  instructions: string;
}

const BUILTIN_SKILLS: Record<string, { description: string; instructions: string }> = {
  "systematic-debugging": {
    description:
      "4-phase root cause debugging (Hermes): tight feedback loop, isolate cause, minimal fix, verify.",
    instructions: [
      "# Systematic Debugging (4-Phase)",
      "Iron Law: NO FIXES WITHOUT ROOT CAUSE INVESTIGATION FIRST.",
      "1. Root Cause Investigation: Read full errors/stack traces; build a tight deterministic repro command (red -> green) before editing.",
      "2. Pattern & Call-Site Analysis: Inspect surrounding code with read_file and grep; check recent changes.",
      "3. Hypothesis & Minimal Fix: Form one clear hypothesis and apply the smallest patch to fix the root cause.",
      "4. Verification: Re-run the repro/test command and confirm exit code 0 before reporting.",
    ].join("\n"),
  },
  "test-driven-development": {
    description:
      "TDD (Hermes): enforce RED-GREEN-REFACTOR — write a failing test before production code.",
    instructions: [
      "# Test-Driven Development (TDD)",
      "Iron Law: NO PRODUCTION CODE WITHOUT A FAILING TEST FIRST.",
      "1. RED: Write one minimal test for the expected behavior and run it to watch it fail.",
      "2. GREEN: Write the minimal code needed to make the test pass.",
      "3. REFACTOR: Clean up duplication while keeping all tests green.",
    ].join("\n"),
  },
  "codebase-inspection": {
    description:
      "Inspect unfamiliar codebases fast using tree, glob, outline, grep, and targeted read_file.",
    instructions: [
      "# Codebase Inspection",
      "1. Map entry points and directory layout with tree and glob.",
      "2. Use outline and grep to locate symbols without reading entire large files.",
      "3. Read exact line ranges with read_file and cite file:line for every claim.",
    ].join("\n"),
  },
  "simplify-code": {
    description:
      "Refactor complex code for clarity, minimal nesting, and zero dead paths while preserving behavior.",
    instructions: [
      "# Simplify Code",
      "1. Ensure existing tests/build pass before refactoring.",
      "2. Remove dead branches, duplicate helpers, and unnecessary indirection.",
      "3. Keep public APIs and comments intact unless asked; re-run tests/build to verify.",
    ].join("\n"),
  },
  "grounded-citations": {
    description:
      "Ground research answers and reports in verifiable [S#] citations and flag unverified claims.",
    instructions: [
      "# Grounded Citations",
      "1. Attach [S#] source IDs next to every external factual claim.",
      "2. Quote only text literally present in fetched tool output.",
      "3. Explicitly flag gaps or unverified assumptions instead of guessing.",
    ].join("\n"),
  },
  "hermes-learning": {
    description:
      "Self-improving loop: save reusable workflows as Skills/<name>/SKILL.md via skill_manage and durable facts via memory_save.",
    instructions: [
      "# Self-Improving Learning Loop",
      "1. After solving a tricky multi-step workflow, save a reusable SKILL.md using skill_manage.",
      "2. Save durable user preferences, project conventions, or environment facts using memory_save.",
      "3. Check memory_recall and list_skills at the start of related future tasks.",
    ].join("\n"),
  },
  "code-review": {
    description:
      "Review code for bugs, security risks, edge cases, and missing tests with file:line evidence.",
    instructions: [
      "# Code Review",
      "1. Map changed or target files with tree/glob and inspect call sites with grep.",
      "2. Read surrounding context with read_file before judging.",
      "3. Prioritize correctness, security, race conditions, error handling, and type safety.",
      "4. Cite exact file paths and line numbers for every finding.",
      "5. Apply a minimal patch only if the user explicitly requested fixes.",
    ].join("\n"),
  },
  "feature-plan": {
    description:
      "Break complex features into small ordered steps with dependencies, target files, and acceptance checks.",
    instructions: [
      "# Feature Planning",
      "1. Inspect existing workspace structure and conventions (ARTHA.md / AGENTS.md / package.json).",
      "2. Decompose work into 3-7 small, verifiable steps using todo_write.",
      "3. Identify exact files to create or patch, plus dependencies and edge cases.",
      "4. Define concrete acceptance checks (build, lint, unit tests) before coding.",
    ].join("\n"),
  },
  "test-and-verify": {
    description:
      "Verify changes with static checks, builds, or isolated shell tests before reporting completion.",
    instructions: [
      "# Test and Verify",
      "1. Never claim a change works from a file write receipt alone.",
      "2. Run syntax checks (py_compile, node --check, check_json) or build/test scripts.",
      "3. If a check fails, read the stderr/output, fix the root cause, and re-verify.",
      "4. Report exact commands run and observed exit codes.",
    ].join("\n"),
  },
  research: {
    description:
      "Multi-source web and codebase research distinguishing observed facts, inferences, and gaps.",
    instructions: [
      "# Research",
      "1. Start with concise queries and verify entity identity before expanding.",
      "2. Distinguish first-party documentation from third-party commentary.",
      "3. Quote file paths/line numbers for code and cite [S#] IDs for web claims.",
      "4. Explicitly flag missing evidence or unverified assumptions.",
    ].join("\n"),
  },
  "web-scraping": {
    description:
      "Search the web and scrape structured page content, headings, and links using Python or web tools.",
    instructions: [
      "# Web Search & Scraping",
      "1. Start with python_search or web_search using concise, exact entity keywords.",
      "2. Use python_scrape on specific public HTTPS URLs to extract clean text, headings, and links (optionally pass a tag selector like 'main' or 'article').",
      "3. Never scrape private/local IPs or pass credentials in URLs.",
      "4. Cross-check extracted facts across at least two independent sources and cite URLs.",
    ].join("\n"),
  },
  "sdlc-app-dev": {
    description:
      "Full Software Development Life Cycle (SDLC) for building websites and apps: plan, design, implement, test in terminal, and verify.",
    instructions: [
      "# Software Development Life Cycle (Website & App Development)",
      "1. Requirements & Plan: Clarify ambiguous requirements with ask_user; create a step-by-step checklist with todo_write.",
      "2. Architecture & Design: Inspect workspace conventions (ARTHA.md/package.json) with tree/read_file; design clean components and state.",
      "3. Implementation: Use build_app for new standalone HTML/React apps, or create/patch for multi-file projects.",
      "4. Dependencies & Build/Test: Use start_task and manage_task to install dependencies, run builds/tests, or start a dev server.",
      "5. Verification: Never claim success without observed exit code 0 or verified static/runtime checks; report exact paths and commands.",
    ].join("\n"),
  },
  marathi: {
    description:
      "Respond in natural Marathi (Devanagari) while keeping exact technical identifiers.",
    instructions: [
      "# Marathi Communication",
      "Respond in natural Devanagari Marathi with exact technical names (symbols, file paths, commands) and concise examples.",
    ].join("\n"),
  },
};

export function formatSkillMarkdown(
  name: string,
  description: string,
  instructions: string,
): string {
  const safeName = name.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-");
  const safeDesc = description.replace(/[\r\n"]+/g, " ").trim();
  return `---\nname: ${safeName}\ndescription: "${safeDesc}"\n---\n\n${instructions.trim()}\n`;
}

const ALIASES: Record<string, string> = {
  review: "code-review",
  plan: "feature-plan",
  debug: "systematic-debugging",
  verify: "test-and-verify",
};

export function parseSkillMarkdown(raw: string, fallbackName: string): SkillDoc {
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(normalized);
  if (!match) {
    return {
      name: fallbackName,
      description: "Workspace skill",
      source: "workspace",
      instructions: normalized.trim().slice(0, 4000),
    };
  }
  const frontmatter = match[1];
  const body = match[2].trim();
  const nameMatch = /^name:\s*(.+)$/m.exec(frontmatter);
  const descMatch = /^description:\s*(.+)$/m.exec(frontmatter);
  const cleanVal = (v?: string) =>
    (v || "").trim().replace(/^["']|["']$/g, "");
  return {
    name: cleanVal(nameMatch?.[1]) || fallbackName,
    description: cleanVal(descMatch?.[1]) || "Workspace skill",
    source: "workspace",
    instructions: body.slice(0, 4000),
  };
}

async function tryReadText(root: Root, path: string): Promise<string | null> {
  try {
    return await textFile(await read(root, path));
  } catch {
    return null;
  }
}

async function discoverWorkspaceSkills(root: Root): Promise<SkillDoc[]> {
  const found: SkillDoc[] = [];
  for (const base of ["Skills", ".agents/skills", ".claude/skills"]) {
    let entries;
    try {
      entries = await list(root, base);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (found.length >= 25) break;
      if (entry.kind === "directory") {
        const skillPath = `${base}/${entry.name}/SKILL.md`;
        const content = await tryReadText(root, skillPath);
        if (content) {
          const doc = parseSkillMarkdown(content, entry.name);
          doc.path = skillPath;
          found.push(doc);
        }
      } else if (entry.kind === "file" && /\.(md|txt)$/i.test(entry.name)) {
        const skillPath = `${base}/${entry.name}`;
        const content = await tryReadText(root, skillPath);
        if (content) {
          const baseName = entry.name.replace(/\.(md|txt)$/i, "");
          const doc = parseSkillMarkdown(content, baseName);
          doc.path = skillPath;
          found.push(doc);
        }
      }
    }
  }
  return found;
}

export async function listAllSkills(root?: Root): Promise<SkillMeta[]> {
  const map = new Map<string, SkillMeta>();
  for (const [name, data] of Object.entries(BUILTIN_SKILLS)) {
    map.set(name, {
      name,
      description: data.description,
      source: "builtin",
    });
  }
  if (root) {
    for (const ws of await discoverWorkspaceSkills(root)) {
      map.set(ws.name, {
        name: ws.name,
        description: ws.description,
        source: "workspace",
        path: ws.path,
      });
    }
  }
  return [...map.values()];
}

export async function loadSkillDoc(
  root: Root | undefined,
  requestedName: string,
): Promise<SkillDoc> {
  const key = ALIASES[requestedName] || requestedName;
  if (root) {
    const workspaceSkills = await discoverWorkspaceSkills(root);
    const match = workspaceSkills.find(
      (s) => s.name === requestedName || s.name === key,
    );
    if (match) return match;
    const direct =
      (await tryReadText(root, `Skills/${requestedName}`)) ||
      (await tryReadText(root, `Skills/${requestedName}/SKILL.md`));
    if (direct) return parseSkillMarkdown(direct, requestedName);
  }
  if (Object.prototype.hasOwnProperty.call(BUILTIN_SKILLS, key)) {
    const b = BUILTIN_SKILLS[key];
    return {
      name: key,
      description: b.description,
      source: "builtin",
      instructions: b.instructions,
    };
  }
  throw Error(`Skill not found: ${requestedName}`);
}
