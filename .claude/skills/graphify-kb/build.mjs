#!/usr/bin/env node
/**
 * Build or update the graphify knowledge graph of the whole repo (one command, first run and every update).
 *
 *   1. graphify update . --force       code + Markdown/YAML/JSON via tree-sitter (local, no LLM, incremental cache)
 *   2. sf-metadata-graph.mjs           Salesforce XML metadata layer (objects, fields, permission sets, layouts, ...)
 *   3. graphify cluster-only .         communities, GRAPH_REPORT.md and graph.html over the combined graph
 *
 * Everything graphify writes goes to .claude/graphify-out/ (GRAPHIFY_OUT), never to the Salesforce project root.
 * The folder carries its own .gitignore ("*"), so the root .gitignore is not touched. Ignore rules for the scan live
 * in .claude/.graphifyignore.
 *
 * --force on step 1: graph.json already holds the metadata layer from the last run, so a plain rebuild has
 * "fewer nodes" and graphify would refuse to overwrite it. Step 2 adds the layer back.
 *
 * Usage: node .claude/skills/graphify-kb/build.mjs [--if-stale]
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
export const OUT = path.join(ROOT, ".claude", "graphify-out");
const GRAPH = path.join(OUT, "graph.json");
const REL_GRAPH = ".claude/graphify-out/graph.json";

function findGraphify() {
  const exe = process.platform === "win32" ? "graphify.exe" : "graphify";
  const candidates = [
    ...(process.env.PATH || "")
      .split(path.delimiter)
      .map((d) => path.join(d, exe)),
    path.join(os.homedir(), ".local", "bin", exe)
  ];
  return candidates.find((p) => fs.existsSync(p));
}

const graphify = findGraphify();
if (!graphify) {
  console.error(
    [
      "graphify is not installed. Install it once (needs no system Python):",
      "  winget install astral-sh.uv            (Windows; macOS/Linux: see https://docs.astral.sh/uv/)",
      "  uv tool install --python 3.12 graphifyy",
      "Then open a new terminal and run this again."
    ].join("\n")
  );
  process.exit(2);
}

// Output folder under .claude, git-ignored by its own .gitignore.
fs.mkdirSync(OUT, { recursive: true });
const selfIgnore = path.join(OUT, ".gitignore");
if (!fs.existsSync(selfIgnore))
  fs.writeFileSync(
    selfIgnore,
    "# graphify build output (local absolute paths, cache). Rebuild with /graphify-kb. Never commit.\n*\n"
  );

const ENV = { ...process.env, PYTHONIOENCODING: "utf-8", GRAPHIFY_OUT: OUT };

function run(label, cmd, args) {
  console.log(`\n▶ ${label}`);
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit", env: ENV });
  if (r.status !== 0) {
    console.error(`✖ ${label} failed (exit ${r.status}).`);
    process.exit(r.status || 1);
  }
}

const first = !fs.existsSync(GRAPH);

// --if-stale: rebuild only when the graph is missing, was built from another commit, or the working tree has
// changes (story planning calls it this way; a current graph is reused as is).
if (process.argv.includes("--if-stale") && !first) {
  const git = (...a) =>
    spawnSync("git", a, { cwd: ROOT, encoding: "utf8" }).stdout.trim();
  const head = git("rev-parse", "HEAD");
  const dirty = git("status", "--porcelain");
  const built = JSON.parse(fs.readFileSync(GRAPH, "utf8")).built_at_commit;
  if (built === head && !dirty) {
    console.log(`Graph is current (commit ${head.slice(0, 7)}). No rebuild.`);
    process.exit(0);
  }
  console.log(
    `Graph is stale (built ${String(built).slice(0, 7)}, HEAD ${head.slice(0, 7)}${dirty ? ", uncommitted changes" : ""}). Rebuilding.`
  );
}
const t0 = Date.now();
run(first ? "Build code graph (first run)" : "Update code graph", graphify, [
  "update",
  ".",
  "--force"
]);
run("Add Salesforce metadata layer", process.execPath, [
  path.join(HERE, "sf-metadata-graph.mjs"),
  ROOT,
  GRAPH
]);
run("Cluster and write report", graphify, [
  "cluster-only",
  ".",
  "--graph",
  GRAPH
]);
run("Most connected nodes", graphify, [
  "god-nodes",
  "--top",
  "10",
  "--graph",
  GRAPH
]);

const g = JSON.parse(fs.readFileSync(GRAPH, "utf8"));
console.log(
  `\n✔ Knowledge graph ${first ? "built" : "updated"} in ${((Date.now() - t0) / 1000).toFixed(1)}s: ` +
    `${g.nodes.length} nodes, ${g.links.length} edges (commit ${String(g.built_at_commit || "").slice(0, 7)}).`
);
console.log(
  "  .claude/graphify-out/graph.html       interactive graph (open in a browser)"
);
console.log(
  "  .claude/graphify-out/GRAPH_REPORT.md  communities, hubs, surprising connections"
);
console.log(
  `  Ask it: graphify explain "<name>" --graph ${REL_GRAPH}  (also affected, path, query, god-nodes)`
);
