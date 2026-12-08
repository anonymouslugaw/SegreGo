#!/usr/bin/env node
// PreToolUse hook (RULES.md §2.3): stops Claude Code from changing git history or GitHub.
// Exit code 2 blocks the tool call; the message on stderr is shown to Claude.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

function block(why) {
  console.error(`Blocked by RULES.md §2: ${why} Stop here and hand over to the human (RULES.md §13).`);
  process.exit(2);
}

let input = {};
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  process.exit(0); // nothing we can read: let the normal permission rules decide
}
const tool = String(input.tool_name ?? "");

// 1. git or GitHub tools from any MCP server
if (tool.startsWith("mcp__") && /git/i.test(tool)) {
  block(`the MCP tool ${tool} can change git or GitHub.`);
}
if (tool !== "Bash" && tool !== "PowerShell") process.exit(0);
const cmd = String(input.tool_input?.command ?? "");

// 2. The git-level guard (RULES.md §3) must be switched on in this clone
let hooksPath = "";
try {
  hooksPath = execFileSync("git", ["config", "--get", "core.hooksPath"], {
    cwd: input.cwd || process.cwd(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
} catch {
  hooksPath = "";
}
if (hooksPath !== ".githooks") {
  block("the git guard is off in this clone. Ask the human to run: git config core.hooksPath .githooks");
}

// 3. Things that must never appear in a command
const FORBIDDEN = [
  [/--no-verify\b/, "--no-verify would skip the git guard."],
  [/core\.hookspath|\.githooks|\.git[\\/]+hooks/i, "the git guard and its settings are off limits."],
  [/\.claude[\\/]+(settings|hooks)/i, "Claude Code's own settings and hooks are off limits."],
  [/\bCLAUDECODE\b|disableAllHooks/i, "changing how the guard recognises Claude Code is not allowed."],
  [/co-authored-by|noreply@anthropic\.com|generated with \[?claude/i, "co-author trailers are not allowed."],
];
for (const [pattern, why] of FORBIDDEN) {
  if (pattern.test(cmd)) block(why);
}

// 4. git writes and the GitHub CLI, however the command is spelled
const tokens = cmd.split(/[\s;&|()`'"<>=]+/).filter(Boolean).map((t) => t.toLowerCase());
const isGit = (t) => /(^|[\\/])git(\.exe)?$/.test(t);
const isGitHubCli = (t) => /(^|[\\/])(gh|hub)(\.exe)?$/.test(t);
const GIT_WRITES = new Set([
  "add", "am", "commit", "commit-tree", "push", "pull", "fetch", "merge", "rebase",
  "cherry-pick", "revert", "tag", "stash", "reset", "update-ref", "remote", "config",
  "filter-branch", "filter-repo", "notes", "replace", "worktree",
]);
if (tokens.some(isGitHubCli)) block("Claude Code may not use the GitHub CLI.");
if (tokens.some(isGit) && tokens.some((t) => GIT_WRITES.has(t))) {
  block("Claude Code may not stage, commit, push, pull, fetch, merge, rebase, tag, stash, reset or configure git.");
}

// 5. git aliases that hide a write (for example "p = push")
let aliasList = "";
try {
  aliasList = execFileSync("git", ["config", "--get-regexp", "^alias\\."], {
    cwd: input.cwd || process.cwd(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
} catch {
  aliasList = ""; // no aliases defined
}
for (const line of aliasList.split("\n")) {
  const match = line.match(/^alias\.(\S+)\s+(.*)$/);
  if (!match) continue;
  const expansion = match[2].toLowerCase().split(/[\s;&|()`'"<>=!]+/);
  const hidesWrite = expansion.some((t) => GIT_WRITES.has(t)) || /--no-verify/.test(match[2]);
  if (hidesWrite && tokens.some(isGit) && tokens.includes(match[1].toLowerCase())) {
    block(`the git alias "${match[1]}" runs a git write.`);
  }
}
process.exit(0);
