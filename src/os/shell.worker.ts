import { Bash } from "just-bash/browser";
self.onmessage = async ({ data }) => {
  try {
    const shell = new Bash({
      cwd: "/work",
      files: { "/work/.workspace": "", ...data.files },
      commands: [
        "awk",
        "cat",
        "cut",
        "diff",
        "echo",
        "find",
        "grep",
        "head",
        "jq",
        "ls",
        "printf",
        "sed",
        "sort",
        "tail",
        "tr",
        "uniq",
        "wc",
        "xargs",
        "bash",
        "sh",
        "mkdir",
        "touch",
        "rg",
      ],
      executionLimits: {
        maxCommandCount: 250,
        maxLoopIterations: 2000,
        maxCallDepth: 24,
      },
    });
    const { stdout, stderr, exitCode } = await shell.exec(data.command);
    self.postMessage({
      stdout: stdout.slice(0, 1800),
      stderr: stderr.slice(0, 500),
      exitCode,
    });
  } catch (e) {
    self.postMessage({ error: String(e) });
  }
};
