---
description: Start (or resume) a user story from Jira - read it, plan it, stop for approval, then build to PR.
argument-hint: [story key or Jira link, e.g. KAN-12]
disable-model-invocation: true
---

# Start a user story

Input: `$ARGUMENTS`

## 0. Fresh session — STOP if not

Every story runs in its **own new session**, so its context (Jira, Confluence, code, deploy output) never mixes with
another story's and the context window starts empty. If this session already has earlier messages or work before
this `/start-story` (including a summary of an earlier conversation), do nothing else and reply only:

"Every story starts in a fresh session. Please run `/clear` (or open a new Claude Code session) and type
`/start-story $ARGUMENTS` again."

Only the first message of a session may start a story. Asking for a missing key (step 1) inside the same story is fine.

## 1. Get the story key

- If the input is empty, ask: "Which story? Give the key (e.g. KAN-12) or the Jira link." and wait.
- Extract the key (`[A-Z][A-Z0-9]+-\d+`) from a key or any Jira link (`/browse/KAN-12`,
  `?selectedIssue=KAN-12`). Upper-case it.
- Jira site: the host of the link if one was given, otherwise `suman-nandy.atlassian.net`.

## 2. Read it from Jira (Atlassian MCP)

- `getJiraIssue` with `cloudId` = the site, `view: "evidence"`. If it has comments, read them with
  `listJiraIssueComments`. Follow linked issues only if the description depends on them.
- If the Atlassian tools are unavailable or need authentication: tell the user to run `/mcp` →
  atlassian → Authenticate, or to paste the story text. Do not continue without the story.

## 3. Readiness check - STOP if not ready

- STOP and say what is missing if the description or acceptance criteria are empty or still template
  text (`…`, `As a … I want …`).
- Warn (do not stop) if the issue type is not Story, or the status is Done / Closed.
- Show a short summary: key, summary, type, status, acceptance criteria as a numbered list.

## 4. Existing work

- Look for the design document in Confluence (**confluence-design** skill, "Find") and the link file
  `.claude/docs/stories/<KEY>.md`. If either exists, read the Confluence page (the master copy), report how far it got
  (plan approved? branch? deployed? PR?) and ask: "Resume from <step> or re-plan?" Wait for the answer.
- `git status` and the current branch: warn about uncommitted changes. Do not create a branch yet.

## 5. Plan - STOP for approval

- Run the **story-to-plan** skill with the story text from Jira. It creates the design document in Confluence (folder _User Story
  Design Document_) and the link file `.claude/docs/stories/<KEY>.md`. Show the Confluence link with the summary.
- Show the plan summary (including the proposed E2E scenarios, for later). End the message with the design document as a
  **clickable link on its own line**, right above the dialog:
  `📄 Design document for review: [<KEY>: <title>](https://suman-nandy.atlassian.net/wiki/pages/viewpage.action?pageId=<id>)`
  (the `viewpage.action` link, never `webUrl`).
- Then ask **one** button question (the AskUserQuestion tool), never a plain-text question. The dialog can hide the
  message above it, so the question text repeats the link:
  header "Plan": "Approve the plan for <KEY>? Review the design document first:
  https://suman-nandy.atlassian.net/wiki/pages/viewpage.action?pageId=<id> . I need your go-ahead because after this I
  build and deploy to esm-dev without stopping, then ask you to verify." Options: **"Approve"** ("Build and deploy,
  then ask me to verify") and **"Need improvement"** ("Tell me what to change in the plan").
  - Do **not** ask about automated tests here; that question comes after you verify the feature (step 8).
  - Put the open questions with your recommendations in the summary; "Approve" means the recommendations are accepted.
- **Need improvement** (or text typed in "Other"/notes): if no text came with it, ask "What should be improved?" and
  wait. Update the Confluence page, show what changed and the clickable link again, and ask the Plan question again
  (with the link and its reason). Repeat until **Approve**.

## 6. Build and deploy (after approval only) — no questions until Verify

Ask every open question in step 5, before approval. After approval, run straight through to the deploy. Stop only for
a real blocker (a deploy failure you can't fix, a hook block, or a scope change), or to ask before a **destructive
change** (deleting a class, field, object or other metadata). Record deviations in the plan and the PR.
Follow "How you work" steps 2-6 in `.claude/CLAUDE.md`:

1. Branch `feature/<KEY>-<short-kebab-name>` from `develop` (from `main` until `develop` exists). Read the Confluence
   design page again before building: it is the master copy and may have been edited since approval.
2. Build — fast. **No Jest tests, no test runs.** The developer reviews, runs and adds tests. Put suggested test cases in
   the plan's Low Level Design.
3. **sf-code-review** skill (one pass): fix every Blocker.
4. **sf-deploy** skill: deploy the story's components with NoTestRun, without asking. Record the job id in the Deployment Tracker.
   Redeploys never need a question (after a fix, or after a deploy failure you can fix).
5. Update the Deployment Tracker on the Confluence page (status, manual steps), the module rule file, and the
   module's page in _Module Wise Design Document_ (**confluence-design** skill, "Update the module design page").
   Commit the work on the story branch (do not push or open the PR yet).

## 7. Verify the feature (gate 2): buttons

Right after the deploy, say clearly what was deployed and how to verify it in esm-dev (steps, the record to open, and
the hard-refresh tip for LWC changes). Then ask **with buttons** (AskUserQuestion):

- question: "Please verify <KEY> in esm-dev. Is the feature working? I am asking because your answer decides whether I
  open the pull request, or fix it first." · header: "Verify"
- options: **"Feature working fine"** ("Ask about automated tests, then open the PR") and
  **"Need improvement"** ("Tell me what to fix").

**Need improvement:** if no text came with it, ask "What should be improved?" and wait. Fix it on the same branch
(no new plan approval unless the scope changes), **redeploy without asking** (NoTestRun), update the Deployment Tracker,
then ask the **Verify** buttons again.

**Feature working fine:** record the verification (who/date) in the Deployment Tracker, then go to step 8 without
further questions.

## 8. Automated tests, then one PR

1. **Automated-test dialog — right after "Feature working fine".** Ask **one** button dialog with two questions,
   each saying why:
   1. header "Auto tests": "<KEY> is verified. Should I generate automated test scripts (Playwright E2E) and run them
      before I open the pull request? I am asking because they take about 5 minutes, create test records named E2E-… in
      esm-dev, and the scripts go into the same PR as the feature." Options: **"Yes, generate and run"** ("Write a TC
      script per acceptance criterion, run them, fix any bug, then open one PR") and **"No, skip"** ("Open the PR with
      the feature code now").
   2. header "Run mode": "If the scripts run, should they run in the background or open a browser? I am asking because
      the browser lets you watch every click but takes longer and opens a window on your screen." Options:
      **"In the background"** ("Headless, about 3-5 minutes, nothing opens") and **"Open the browser"** ("Visible
      Chrome in slow motion"). Ignored when question 1 is "No".

   **Yes** (no more questions), all on the **story branch**:
   - **e2e-test** skill (e2e-tester subagent): write the plan's `TC-nn` scripts (`/write-e2e-test` rules, without its
     approval dialog — the user just said yes), then run them in the chosen mode (background:
     `npx playwright test …`; browser: `npm run test:e2e:watch -- …`).
   - A **story-caused** failure (a bug) → fix the feature, redeploy (NoTestRun, no question), re-run the scripts. List
     every such fix in the PR and tell the user what changed after their verification. A script bug (selector, timing)
     → fix the script and re-run.
   - Commit the scripts, page objects and README with the feature code. Record the result in the Deployment Tracker
     (row "E2E UI tests").

   **No:** write "E2E skipped by the user" in the Deployment Tracker.

2. **pr-description** skill → `git push -u origin <branch>` → `gh pr create`: **one PR** for the story, with the
   feature code and, if chosen, the test scripts. List the manual steps, "Verified in esm-dev by <user> on <date>", the
   automated-test result table (or "E2E skipped by the user"), any fixes made after verification, and "Jest/Apex tests:
   developer to run". Never open a separate test PR.

## 9. Close the story

Without further questions:

1. Merge the PR: `gh pr merge <number> --merge` (keep the branch; stacked PRs depend on it). If the PR is stacked on
   another feature branch, say that it merged into that branch and reaches `main` when the base PR merges.
2. Jira: move <KEY> to **Done** and comment with the merged PR link.
3. Confluence page: set Status to "Verified and merged" and record the merge in the Deployment Tracker.
   Update Status in the link file; commit and push.
4. Refresh the knowledge graph so the next story plans against the merged code:
   `node .claude/skills/graphify-kb/build.mjs` (local, about 6 s; output in `.claude/graphify-out/`, git-ignored, never commit it).
   If graphify is not installed, say so in one line and continue.
5. End with exactly this line on its own: **✅ Process completed. Ready for the next story.** Then, on the next line:
   "Start the next story in a new session: run `/clear`, then `/start-story <KEY>`."

## 10. Jira updates

- When the plan is approved, move <KEY> to In Progress and comment with the decisions, the branch name and
  the Confluence design document link.
- When the feature is verified, comment "Verified by <user> on <date>".
- When the automated tests ran, comment the passed/failed result.
- When the PR is open, comment the PR link on <KEY>.
- When the PR is merged, move <KEY> to Done (step 9).
- Never put org IDs, usernames or credentials in Jira comments.
