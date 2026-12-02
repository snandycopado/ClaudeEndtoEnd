---
name: graphify-kb
description: Build or update the graphify knowledge graph of the whole Salesforce repo (Apex, triggers, LWC, Salesforce metadata, .claude docs, CI) and answer questions from it. Use when the user runs /graphify-kb, asks to generate or refresh the knowledge graph / knowledge base, or asks where something is used, what depends on it, or how two components connect.
---

# Knowledge graph (graphify)

Framework page (design, methodology, setup): [Knowledge Graph Framework (graphify)](https://suman-nandy.atlassian.net/wiki/pages/viewpage.action?pageId=3145730)
in Confluence _Framework Document_ (page id in `.claude/confluence.json`).

One command for the first build and every update:

```
node .claude/skills/graphify-kb/build.mjs              # --if-stale: rebuild only when out of date
```

It runs three steps, all local (no LLM, no API key, nothing leaves the machine), about 10 seconds:

1. `graphify update . --force`: tree-sitter extraction of Apex (`.cls`, `.trigger`), LWC JavaScript, the `.claude`
   Markdown (rules, docs, skills, agents), YAML and JSON. The AST cache makes updates incremental.
2. `sf-metadata-graph.mjs`: the **Salesforce metadata layer** graphify cannot parse (its XML is skipped):
   - objects, fields (with lookups), record types, validation rules, field sets and list views;
   - permission sets (object, field, class, app and custom-permission grants);
   - layouts (the fields they display) and FlexiPages (the LWCs on them, the object they serve);
   - Custom Metadata records, Path assistants, the app and its overrides, tabs, custom labels and email templates.

   It also links the Apex classes, triggers and LWCs to the objects, fields and labels they use:
   - LWC `@salesforce/schema|apex|label` imports;
   - Apex mentions of custom objects and fields (a bare `Field__c` that exists on several objects is marked INFERRED).

3. `graphify cluster-only .`: communities, `GRAPH_REPORT.md` and `graph.html` over the combined graph.

Output: **`.claude/graphify-out/`** (via `GRAPHIFY_OUT`). The folder has its own `.gitignore` (`*`): it holds local
absolute paths and is rebuilt in seconds. Scan ignore rules: `.claude/.graphifyignore`. Nothing is written to the
repo root and no project file (`.gitignore`, `package.json`, `sfdx-project.json`, `force-app/`) is changed: the
Salesforce project structure stays untouched.

## When the user runs /graphify-kb

1. Run the build command above from the repo root (Bash). If it exits 2, graphify is not installed. Install it
   (`winget install astral-sh.uv`, then `uv tool install --python 3.12 graphifyy`; Python 3.12 because tree-sitter has
   no Windows wheel for newer versions) and run it again.
2. Report the node and edge counts, the top hubs (`god-nodes`) and the two output files. Mention that
   `.claude/graphify-out/graph.html` opens in a browser.
3. Don't commit `.claude/graphify-out/`.

Run it again after a story is merged, after `git pull`, or whenever the user asks. There is no hook or watcher on
purpose: `.claude/settings.json` and the hooks are protected, and the guard hooks must stay the only automation.

## Answering questions from the graph

Use the graph before grepping when the question is about structure or impact. Always check the answer in the files it
points to: the graph shows where to look, the code is the truth.

| Question                                    | Command                                                                                               |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Where is X used / what breaks if I change X | `graphify affected "<node>" --depth 2 --graph .claude/graphify-out/graph.json`                        |
| What is X and what connects to it           | `graphify explain "<name>" --graph .claude/graphify-out/graph.json` (e.g. `"Product2.AI_Product__c"`) |
| How does A reach B                          | `graphify path "A" "B" --graph .claude/graphify-out/graph.json`                                       |
| Open question                               | `graphify query "<question>" --budget 2000 --graph .claude/graphify-out/graph.json`                   |
| Architectural hubs                          | `graphify god-nodes --top 15 --graph .claude/graphify-out/graph.json`                                 |

- Names are labels: metadata nodes read `Object.Field__c`, `PermissionSet <Name>`, `Layout <Name>`,
  `FlexiPage <Name>`, `Label.<Name>`, `<Type>.<Record>` (Custom Metadata).
- Exit code 3 means the name is ambiguous. Retry with the listed node id (e.g. `sf_object_onboarding_task_c`).
- Exit code 4 means no match. Rebuild the graph if the item is new.
- Impact analysis for a story (impact-analyzer, story-to-plan) can start from `graphify affected` and then confirm with
  Grep. The graph does not see dynamic references (string-built SOQL, `Schema.getGlobalDescribe`, Flow XML).

## Limits

- **Flows:** not in the repo today. When flows are added, extend `sf-metadata-graph.mjs` with them.
- **Unsupported XML:** XML types the script doesn't know stay out of the graph. graphify's warning
  "N files have no supported extractor" refers to the XML that step 2 covers.
- **Markdown depth:** Markdown is read structurally (headings and links). graphify's optional LLM pass for documents
  (`/graphify --update` with graphify's own skill, or `graphify extract --backend …`) is not used, because it costs
  tokens or needs an API key.
- **Community names:** heuristic. If an LLM API key is set in the environment, `cluster-only` may use it to name
  communities.
