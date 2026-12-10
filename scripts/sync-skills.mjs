#!/usr/bin/env node
// Mirrors .agents/skills (the source of truth, read by Codex, Copilot,
// OpenCode and Cursor) into .claude/skills (the only folder Claude Code reads).
//   node scripts/sync-skills.mjs          copy
//   node scripts/sync-skills.mjs --check  exit 1 if the mirror is out of date
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const src = join(root, ".agents", "skills");
const dst = join(root, ".claude", "skills");

function listFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? listFiles(p) : [p];
  });
}

if (process.argv.includes("--check")) {
  const a = listFiles(src).map((f) => relative(src, f)).sort();
  const b = listFiles(dst).map((f) => relative(dst, f)).sort();
  const diff =
    a.length !== b.length ||
    a.some((f, i) => f !== b[i] || !readFileSync(join(src, f)).equals(readFileSync(join(dst, f))));
  if (diff) {
    console.error(".claude/skills is out of date. Run: node scripts/sync-skills.mjs");
    process.exit(1);
  }
  console.log("Skills in sync.");
} else {
  rmSync(dst, { recursive: true, force: true });
  cpSync(src, dst, { recursive: true });
  console.log(`Copied ${listFiles(dst).length} files to .claude/skills`);
}
