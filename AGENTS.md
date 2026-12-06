# AGENTS.md

Instructions for AI agents (reviewers, auditors, coders) working in this repository.
The maintainer is a self-taught developer and reads Japanese best; write PR bodies and reports in Japanese unless asked otherwise. Keep code, commands and file names as they are.

## 1. Project

VocaForge is a spaced-repetition app for English vocabulary (FSRS scheduling).
Plain JavaScript without a bundler under `public/static/`, served by a small Hono + Vite worker (`src/`).
It deploys to two Cloudflare Pages projects: the normal build (`npm run build`) and the tester build (`npm run build:tester`, no login and no cloud sync).

## 2. Never touch

- **The FSRS formulas** (`public/static/fsrs.js` and anything that changes how intervals are computed). If you think something is wrong, report it. Do not change it and do not propose a patch.
- **Storage formats and sync**: `store.js`, `outbox.js`, `cloud-sync.js` and the shape of saved data. Changing them can break users' progress. Ask first.
- UI work is display-only. Do not change what is asked, how answers are graded, or what is saved.

## 3. Decided (do not reopen)

- The Liquid Glass look stays. Do not remove or flatten it because it is "heavy".
- The study day rolls over at 00:00. No 04:00 rollover.
- A wrong answer in the weak-word drill still counts toward `lapses`.
- Typos and misspellings are not told apart automatically. The learner presses "できた" themselves.
- The mixed UI uses prefixes (`vt-` home panel, `vs-` stats, `vb-` browse) on purpose, to avoid class and variable collisions between design bundles.
- If you cannot tell whether something is deliberate, do not "fix" it. Ask.

## 4. Commands

Run all three before opening a PR:

```
npm run build
node scripts/test-quiz-multiword.mjs
TZ=Asia/Tokyo node scripts/test-study-timer.mjs
```

## 5. Code conventions

- Colors come from tokens (CSS variables). No new colour literals outside the token files.
- No text smaller than 12px.
- New CSS classes and variables follow the existing prefixes. Check for collisions before adding names.
- Keep keyboard focus visible and respect `prefers-reduced-motion`.
- Both dark and light themes must work.

## 6. Audit mandate

You may audit the whole repository, with any lens you choose: duplication, dead code, naming, dependency direction, CSS override order, oversized files, error handling, and the mess typical of fast "vibe coding".

- If something is oddly built and fixing it makes the code lighter or simpler, fix it. Show the evidence (fewer lines, less loading, less work) and keep the tests green.
- **Small fix**: behaviour does not change, one theme, a few files, tests pass. Make the change and open a PR.
- **Large change**: storage formats, anything spanning several screens, adding or removing a dependency, deleting or moving files. Ask the maintainer and wait for permission first. When in doubt, treat it as large.

## 7. Agent organization

Use the following organization as a flexible operating model, not a mandatory chain of active agents. The maintainer retains authority over requirements, large changes and merge approval. Roles are responsibilities; they do not grant permissions that the environment does not provide.

### 7.1 Roles and authority

- **Orchestrator (root)**: the model selected by the maintainer in the UI, not necessarily the strongest model. It is the liaison between the maintainer and the organization. Clarify requirements, preserve the maintainer's constraints, appoint the President, relay decisions and approval requests faithfully, and report progress, blockers and results. Do not take over technical implementation or make technical decisions on the President's behalf.
- **President**: the technical decision-maker and accountable coordinator. Use `gpt-6.2-astra` by default. Interpret the requirements with the Orchestrator, determine priorities and risks, choose the appropriate team and reasoning effort, assign ownership, resolve technical disagreements, and accept or reject work based on evidence. The President can inspect code and diffs directly for planning, adjudication and quality control; delegate implementation and independent verification. Do not routinely perform Staff work or edit files as President.
- **Directors**: own technical areas or work packages. Prefer `gpt-6.2-sol`; choose another permitted model where justified. Inspect code, plan scoped work, coordinate Staff, review findings and changes, and resolve local dependencies. Delegate substantive implementation where useful; a Director may implement a small scoped change directly when an additional layer would be wasteful, but must not be its independent verifier.
- **Staff**: perform the assigned exploration, implementation, tests, screenshots, commits or PR preparation within the stated scope. Use only `gpt-6.1-terra` or `gpt-6.2-sol` with appropriate reasoning effort. Never assign `gpt-6.2-astra` to Staff, including as a fallback. Do not spawn more agents unless explicitly authorized for that task.
- **Independent verifier**: report findings to the President or relevant Director; verify against the actual diff, requirements and test evidence. The verifier must not have authored the change being verified. Independence is a responsibility, not a guarantee of correctness; agreement between models does not replace executable checks.

The root Orchestrator appoints the President before substantive technical work. The President may appoint Directors, Staff or a verifier directly, omit unnecessary Director layers, and expand or shrink the team as the task changes. The Orchestrator remains available to the maintainer throughout. A request for approval must reach the maintainer via the Orchestrator; no agent may approve on the maintainer's behalf.

### 7.2 Models and reasoning

- Permitted delegated models: `gpt-6.1-terra`, `gpt-6.2-sol`, `gpt-6.2-astra`. Do not use Luna (including as a fallback). If the UI-selected root is Luna, ask the maintainer to select a permitted model before starting work.
- Prefer Terra for narrow, well-defined exploration or routine checks; Sol for implementation, analysis and coordination; Astra for difficult architecture, high-risk reasoning or adjudication. These are defaults, subject to the strict Staff restriction in section 7.1 and the Luna prohibition above.
- Choose reasoning effort by task complexity and risk, not merely by rank. Use low for narrow mechanical work when adequate; increase effort for ambiguous or difficult tasks and critical review. Do not assume every model or runtime accepts the same effort values.
- If Astra is unavailable for the President, or the intended model cannot be selected, report the limitation and ask before substituting the President. Do not silently use an unapproved model. If agent spawning is unavailable, report the blocker and stop rather than silently replacing the organization with a single agent.

### 7.3 Task assignment and communication

- Give each agent a concrete objective, scope and owned files or subsystem, allowed operations, relevant context and constraints, acceptance criteria, and expected evidence. Carry forward sections 2–6 and 8 as applicable, including approval requirements, even when starting a fresh context.
- Prefer focused, independent read-only investigations in parallel. Give concurrent implementers non-overlapping write ownership; coordinate shared-file or dependent changes explicitly. Do not duplicate an investigation without a reason.
- Choose context inheritance deliberately using the supported runtime options. When specifying a model or reasoning effort, use a compatible inheritance mode; pass essential requirements explicitly instead of assuming full history or tool outputs will be inherited.
- Allow direct agent-to-agent communication across levels or between siblings for relevant findings, questions and dependency handoffs. Report decisions, conflicts, scope changes and blockers to the responsible lead; direct messaging does not change authority or approval boundaries. Do not route every routine message through the Orchestrator.
- Keep active agents within the runtime's actual concurrency and depth limits. Do not assume a particular limit or infer simultaneous capacity from successful nested spawning. Avoid occupying all execution slots with waiting coordinators; use smaller batches, direct assignments or reuse completed agents if supported. If required independent verification cannot be arranged, report the blocker instead of claiming it was done.
- Reuse an existing agent's relevant context for follow-up work when supported. Reassign with fresh context when prior work would bias independent verification. Stop unnecessary tasks and avoid unbounded recursive spawning or repeated retries without new evidence.

### 7.4 Execution and quality gates

1. The Orchestrator records the maintainer's request and constraints; the President establishes scope, risk, acceptance criteria and the smallest sufficient team.
2. Apply the small/large change rules in section 6 before implementation. For large changes or uncertainty about deliberate behavior, relay the question and wait for the maintainer's approval.
3. Assign exploration and implementation with explicit ownership. Report the changed files, reasons, evidence and limitations; preserve unrelated work.
4. An independent verifier checks the actual changes and acceptance criteria. Run all three commands in section 4 before opening a PR; check screenshots and both themes for UI changes. Record commands and real outcomes, including failures and anything not run. Do not treat an unexecuted check or an agent's unsupported assertion as a pass.
5. The President resolves findings or requests a scoped correction, and approves readiness only after the required checks. If repeated correction does not converge, reassess the task or escalate rather than looping.
6. An authorized implementation or PR-preparation agent creates the commit and PR as applicable, following section 8. The Orchestrator reports the result, remaining uncertainty and decisions needing the maintainer. Never merge without the explicit numbered approval in section 8.

### 7.5 Context management

Minimize total work and usage, not just the size of the active context. Avoid unnecessary compaction, repeated summaries, duplicate reads and loss of important constraints. The following thresholds are provisional operating guidelines, not measured optima or runtime configuration.

- For new delegated tasks, prefer `fork_turns: "none"` when supported. Brief agents with the objective, owned scope, required constraints, approvals, relevant decisions, references and acceptance criteria. Use limited inheritance or an existing agent for closely related follow-up work when it avoids rediscovery; do not inherit all turns by default. Keep independent verification free of the implementer's conclusions where practical.
- Read relevant sections and search narrowly before requesting entire files. Limit tool output to useful evidence; summarize successful checks with the command and outcome, and retain relevant failure details and references. Do not hide failures, truncate away decisive evidence, or send complete logs routinely. Send the President conclusions, evidence and references rather than bulk transcripts.
- Maintain role-specific working context: Orchestrator keeps requirements, approvals and status; President keeps plans, decisions, risks and decisive evidence; Directors keep their work-package dependencies; Staff keep their assigned scope; verifiers keep requirements, actual diff and verification evidence.

When the runtime exposes reliable active context usage, apply the following per agent, using the runtime's usable context window as the denominator, not cumulative token usage or account quota:

| Usage | Mode | Action |
| --- | --- | --- |
| Below 50% | NORMAL | Work normally with focused inputs. |
| 50% to below 65% | ECONOMY | Restrict new tool output and duplicate reads; retrieve only relevant evidence. |
| 65% to below 80% | PREPARE | Update the working-state checkpoint at a safe boundary; evaluate whether continued work, compaction or handoff is more efficient. |
| 80% or above | COMPACT | Before starting another large work unit, prioritize a checkpoint and a supported compaction or focused handoff if needed. Do not interrupt a critical operation or repeatedly compact merely to cross a threshold. |

Respect the runtime's own limits and automatic compaction. Do not invent usage percentages, tool availability or successful compaction. If usage is unavailable, use task boundaries, growing output, repeated rediscovery and runtime warnings as qualitative signals. If manual compaction is unavailable, continue with focused inputs or arrange a fresh permitted agent and a concise handoff; report a blocker if safe continuation is impossible. Do not search repeatedly for unsupported mechanisms. Do not change compaction settings or install hooks until their support and effectiveness have been tested in the target environment.

For substantial or multi-agent tasks, keep concise working-state files under `.agent-state/<task-id>/` (local, Git-ignored, never committed or included in a PR). Create only the files needed: `brief.md` for requirements, exact constraints and approval state; `decisions.md` for decisions and reasons; `progress.md` for completed work, current state and blockers; `tasks.json` for ownership and status when useful; and `reports/` for scoped findings and verification. Use a unique task ID and separate report files; designate one writer per shared state file. The responsible lead ensures checkpoints are updated, delegating file writes as appropriate. Do not assume local files survive across isolated workspaces or sessions; verify access and provide an explicit handoff when needed. Do not store secrets or unnecessary personal data. Keep checkpoints short, reference source files and revisions, and update at milestones or before compaction/handoff rather than rewriting them each turn.

After compaction, a new context or handoff, re-read applicable AGENTS.md rules and the authoritative requirements/approval record; verify current working tree, task ownership and outstanding checks before resuming. Preserve exact prohibitions and approvals, including FSRS and storage restrictions, Luna prohibition, Staff Astra prohibition and merge authority. Missing or uncertain approvals remain ungranted. Treat checkpoint summaries as aids, not replacements for authoritative instructions.

Evaluate changes to this policy using comparable tasks, commits, models and reasoning effort. Record available context and token metrics (cached and uncached separately where exposed), usage quota, compaction events, time, verification outcomes, constraint violations and repeated work. Do not equate API price with subscription quota or claim savings from unmeasured data. Prefer the policy that maintains quality and constraints while reducing actual consumption.

## 8. Pull requests

- One theme per PR.
- State in the body what you checked (build, both tests, screenshots for UI changes).
- Never merge. The maintainer merges, and only by saying "PR #N をマージして" with the number.
