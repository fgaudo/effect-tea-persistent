// Checks every relative link of the repository's `.md` files, and fails on one whose target is missing. It fails too on
// the citation of a numbered note in a `.ts` file: the notes are deleted, and a comment says its reason itself. It
// reads no report of `docs/reports/`, since a report quotes sentences with the links of their own page, and code.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const root = resolve(process.argv[2] ?? ".");
const skip = new Set(["node_modules", "dist", ".git"]);
const reports = join(root, "docs", "reports");

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (skip.has(name) || path === reports) return [];
    return statSync(path).isDirectory() ? files(path) : /\.(md|ts)$/.test(name) ? [path] : [];
  });

const broken: string[] = [];
for (const file of files(root)) {
  const text = readFileSync(file, "utf8");
  if (file.endsWith(".md")) {
    for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = match[1];
      if (target === undefined || /^(https?:|mailto:|#)/.test(target)) continue;
      const path = target.replace(/#.*$/, "");
      if (path === "") continue;
      const resolved = resolve(dirname(file), decodeURIComponent(path));
      if (existsSync(resolved)) continue;
      broken.push(`${file}: ${target}`);
    }
  }
  if (file.endsWith(".ts")) {
    for (const match of text.matchAll(/\bdecisions? 0\d{3}/g)) broken.push(`${file}: ${match[0]} cites a note`);
  }
}

if (broken.length > 0) {
  console.error(broken.join("\n"));
  console.error(`${broken.length} broken link(s) or citation(s)`);
  process.exit(1);
}
console.log("every link and citation resolves");
