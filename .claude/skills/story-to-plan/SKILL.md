---
name: story-to-plan
description: Turn a user story (e.g. "Implement ONB-012") into a design document in Confluence (master copy, folder User Story Design Document) plus a link file at .claude/docs/stories/<KEY>.md, then STOP for human approval. Use at the start of every story, before writing code.
---

# Story to impact plan

1. Get the story key, title, description and acceptance criteria. If only a key or link was given, read it
   from Jira via the Atlassian MCP (`getJiraIssue`); if that is unavailable, ask the user to paste the story.
2. **Gather context from three sources.** Each source has its own role; none replaces another.

   | Source                     | Answers                                    | Trusted for                     |
   | -------------------------- | ------------------------------------------ | ------------------------------- |
   | Confluence design pages    | why it is built this way: decisions, rules | intent (the design master copy) |
   | Knowledge graph (graphify) | what exists and what connects to what      | structure, where to look        |
   | The code                   | what actually happens                      | final say                       |
   - **2a. Confluence (always, not optional).** Read the module page(s) the story touches, the framework pages if a
     framework is involved, and earlier story pages in the same module (**confluence-design** skill, "Read"). Note
     the pages read; they go in the plan's _Sources_ line.
   - **2b. Knowledge graph.** Make it current: `node .claude/skills/graphify-kb/build.mjs --if-stale` (rebuilds only
     when stale, about 6 s). Then, from the repo root (skill **graphify-kb** for the commands and node names; every query takes `--graph .claude/graphify-out/graph.json`):
     - `graphify explain "<name>"` for every object, field, class or LWC the story names (what it is, what links to it);
     - `graphify affected "<node>" --depth 2` for everything the story will **change** (the blast radius);
     - `graphify path "A" "B"` when two modules seem connected (e.g. Onboarding ↔ LCM through Account);
     - hub check: a changed node in `graphify god-nodes --top 15` (Account, AppLogger, the Account layouts, …) is a
       risk to flag for the architect;
     - note `built_at_commit` from `.claude/graphify-out/graph.json` for the _Sources_ line.
   - **2c. Code check.** Read the files the graph pointed to, and Grep for what the graph cannot see: string-built
     SOQL, `Schema.getGlobalDescribe`, dynamic field names, Flows. The graph shows where to look; the code decides.
   - **2d. Reconcile.** Where the Confluence module page and the graph or code disagree (a field, permission or
     dependency the page doesn't mention, or one it mentions that no longer exists), that is documentation drift:
     list it as an open question with a recommendation (usually: update the module page in this story).

   Then delegate the analysis to the `story-analyst` subagent (and `impact-analyzer` if shared Account metadata, a
   framework or an integration is touched). The subagents cannot reach Confluence or run graphify, so give them the
   story text, the Confluence content and the graph output (explain / affected / path). If you do the analysis in the
   main session instead, say so in the summary.

3. Write the design document **in Confluence** (the master copy) with the **confluence-design** skill ("Create"): a
   page `<KEY>: <title>` in the folder _User Story Design Document_, with the content of `plan-template.md` in this
   folder. Then write the link file `.claude/docs/stories/<KEY>.md`. If Confluence is unavailable, use that skill's
   fallback. The document has four sections:
   **1. Story Description**, **2. High Level Design**, **3. Low Level Design**, **4. Deployment Tracker** (including
   manual steps). Keep every section; write "None" rather than deleting one. List open questions in the summary.
   Fill the **Impact (knowledge graph)** table in the Low Level Design from step 2b, with every row checked in the code
   (2c), and the **Sources** line (Confluence pages read, graph commit).
   Do not plan Jest tests or test runs; list suggested test cases for the developer in the Low Level Design.
4. Branch name goes in the plan: `feature/<KEY>-<short-kebab-name>`.
5. STOP. Show the plan summary (files to change, risks, open questions with recommendations) and ask with the
   AskUserQuestion buttons **"Approve"** / **"Need improvement"** (see `.claude/commands/start-story.md` step 5).
   Show the Confluence page as a **clickable link on its own line** right above the buttons
   (`[<KEY>: <title>](https://suman-nandy.atlassian.net/wiki/pages/viewpage.action?pageId=<id>)`) and repeat the URL in
   the question text, so the user can open the document for review while the dialog is open. Do not ask about E2E
   tests here (that comes after the story PR). On "Need improvement", get the text, update the Confluence page and ask
   again, with the link again. Do not create the branch or edit any metadata until the user
   clicks Approve.
6. After approval, update the Confluence page: the Approval section (who/when) and Status Approved. Then read it again
   (people may have edited it) and continue with the build from that version.
