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

Run all three baseline commands on the final candidate before opening a PR:

```
npm run build
node scripts/test-quiz-multiword.mjs
TZ=Asia/Tokyo node scripts/test-study-timer.mjs
```

Run `node scripts/test-browse.mjs` for changes to vocabulary data/normalization, search, navigation, rendering, or sync-driven screen refresh. For changes to modal lifecycle, keyboard/focus behavior, study/session/flashcard routes, or study-timer dialogs, run `node scripts/test-modal-browser.mjs http://localhost:3000/` against an isolated local server with supported Chromium (set `CHROMIUM_BIN` if needed). Run `npm run build:tester` for build, auth, startup, shared asset or dependency changes affecting the tester. Add and register focused regression tests for newly fixed defects. Execute applicable checks on the combined final candidate; CI results may be reused for the identical revision and environment, but do not substitute an unrelated PR's success. Record skipped or unavailable required checks as blockers, not passes. Never test production authentication or mutate real learner data without explicit approval.

Run the FSRS characterization (`scripts/test-fsrs-characterization.mjs`) and persistence (`scripts/test-persistence.mjs`) suites with `TZ=Asia/Tokyo` for every PR as part of the baseline once each is introduced. Register both in CI. After introduction, a missing suite is a failed baseline check. Treat these as persistent safeguards, not one-off audit scripts. For changes to HTML rendering, include an inert markup regression for externally supplied text where applicable.

For protected FSRS, storage, and sync behavior, prefer characterization tests (existing output and data round-trip invariants) and independent specification checks. Tests do not authorize a change to the protected implementation. Use isolated fixtures, deterministic clocks/randomness, and mocked remote services; identify what is not covered. A characterization baseline is not proof of correctness.

## 5. Code conventions

- Colors come from tokens (CSS variables). No new colour literals outside the token files.
- No text smaller than 12px.
- New CSS classes and variables follow the existing prefixes. Check for collisions before adding names.
- Keep keyboard focus visible and respect `prefers-reduced-motion`.
- Treat imported backups, synchronized data, network errors and user-provided strings as untrusted at the rendering boundary. Escape text/quoted attributes or use safe DOM text setters; do not interpret arbitrary external values as HTML. Preserve explicitly supported formatting only through narrowly defined handling. Do not change storage schemas as a shortcut for rendering safety.
- Both dark and light themes must work.

## 6. Audit mandate

You may audit the whole repository, with any lens you choose: duplication, dead code, naming, dependency direction, CSS override order, oversized files, error handling, and the mess typical of fast "vibe coding".

- If something is oddly built and fixing it makes the code lighter or simpler, fix it. Show the evidence (fewer lines, less loading, less work) and keep the tests green.
- **Small fix**: behaviour does not change, one theme, a few files, tests pass. Make the change and open a PR.
- **Large change**: storage formats, anything spanning several screens, adding or removing a dependency, deleting or moving files. Ask the maintainer and wait for permission first. When in doubt, treat it as large.

## 7. Agent organization (v3.2 — trial)

Use an adaptive organization, not a mandatory hierarchy. Optimize total work and quality together. The maintainer retains authority over requirements, large changes and merge approval. Roles do not grant permissions that the environment does not provide. Resource savings never justify narrowing the requested scope, skipping required checks or silently accepting unresolved risk.

### 7.1 Roles and authority

- **Orchestrator (root)**: the model selected by the maintainer in the UI. Own requirements, scope, risk, acceptance criteria, task decomposition, resource allocation, technical decisions, quality control and communication with the maintainer. May investigate, implement and prepare PRs directly within authorized scope. Choose the smallest sufficient team and expand or shrink it when the evidence warrants. Remain available to the maintainer; never approve on the maintainer's behalf.
- **Expert**: an on-demand specialist, not a standing manager or an extra approval layer. Provide scoped technical analysis, architecture, diagnosis, counterexamples, or adjudication when specialized judgment can materially improve a decision. Prefer Astra at suitable effort for reasoning-intensive specialist work when available; choose another permitted model when the evidence or runtime constraints favor it. Return evidence, assumptions, alternatives, limitations and recommendations. Experts are not automatically independent verifiers of their own work.
- **Directors**: optional technical work-package leads when coordination or dependency management genuinely warrants a separate layer. Select the model according to section 7.2. Own scope and dependencies, assign authorized Staff work and review results. May implement directly when efficient, but must not independently verify their own changes.
- **Staff**: perform scoped exploration, implementation, tests, screenshots, commits or PR preparation. Any permitted model in section 7.2 may serve as Staff; assign reasoning-intensive work to Astra by default when available and justified. Do not spawn more agents unless explicitly authorized for that task.
- **Independent verifier**: check actual changes against authoritative requirements, diff and executable evidence; challenge important claims, not merely endorse the author's report. Must not have authored the change being verified. Prefer Astra Medium for substantive reasoning-based verification, increasing effort only when justified. The verifier may use the same model family as the implementer, but must be a separate agent/context with independent responsibility and access to authoritative requirements, actual diffs and executable evidence. Report directly to the Orchestrator or relevant lead; no author may sign off as their own independent verifier.

There is no mandatory President, Director, Expert or fixed team size. A single root may handle a narrow read-only task; every implementation still requires independent verification before a PR. For substantial audits or consequential claims, arrange independent verification proportionate to the risk and distinguish unverified findings. Approval requests go to the maintainer via the Orchestrator.

### 7.2 Models, reasoning and adaptive allocation

- Permitted delegated models: `gpt-6.1-terra`, `gpt-6.2-sol`, `gpt-6.3-astra`. Do not use Luna (including as a fallback). If the UI-selected root is Luna, ask the maintainer to select a permitted model before starting work.
- All permitted models may serve in any role; there is no Astra-specific role prohibition. The maintainer selects the root in the UI. Recommend Astra Medium as the provisional starting point for substantive design, implementation, coordination, specialist reasoning and independent verification, when that model and effort are actually available. This is a trial preference, not a claim that Astra is always cheaper or better.
- For mechanical edits, exact comparisons, deterministic checks and other well-defined routine tasks, prefer direct tools/scripts or the least costly sufficient permitted model (e.g. Terra or Sol at suitable low effort). Avoid using an agent solely to repeat a tool result. For complex state transitions, concurrency, cross-system interactions, learner-data integrity or ambiguous evidence, start with Astra Medium where supported; use High or Extra High (XHigh) when evidence or unresolved risk warrants it. Sol and Terra remain valid alternatives when their measured task-level results, availability or constraints favor them. Do not automatically prefer Sol High to Astra Medium merely because of the model tier.
- Optimize total consumption to a verified outcome: actual subscription quota, elapsed and active work time, retries, repeated work, handoffs, verification quality and unresolved defects. Do not infer relative costs from model labels, nominal API prices, unverified quota multipliers or incomparable tasks. Treat the maintainer's usage observations as provisional evidence; distinguish self-reported estimates from measured telemetry and mark unavailable model-level figures unknown. Record current quota window and known changes when relevant; do not assume promotional or plan conditions are permanent. Reassess the default if comparable evidence contradicts it.
- Choose verifier model and reasoning effort independently of the implementer's. Mechanical verification may use direct tools or a lower-effort model, but independent sign-off still requires a separate non-author verifier when mandated. For each substantial verification assignment, record the specific risk, executable evidence, why the model and effort are sufficient, a cheaper alternative considered and escalation criteria. Higher reasoning alone is not evidence of correctness. Do not skip required independent verification for quota reasons.
- Use only model IDs and reasoning-effort values actually supported by the runtime. Do not require escalation through every model or effort tier. When the preferred model or effort is unavailable, disclose the limitation and select a permitted alternative within the maintainer's authorization; never silently substitute or use Luna. Stop before affected quality gates if adequate independent verification cannot be arranged.
- Before substantive work, assess scope, consequence of error, difficulty, uncertainty, separability, verification cost and acceptance criteria. Select the minimum sufficient initial team. Reassess at meaningful milestones, when contradictory evidence appears, when a consequential causal or architectural question remains unresolved, or when an important blind spot or dependency warrants additional analysis. Severity alone does not imply a need for Astra; cheap reproducible evidence may resolve a severe issue. Conversely, do not skip necessary expertise because of quota savings. Distinguish a missing fact or maintainer decision from a reasoning problem.
- For substantial or multi-agent tasks, record initial and revised allocation decisions in `.agent-state/<task-id>/decisions.md` at the time of decision: issue, available evidence, risk/uncertainty, expected value of additional work, why an Expert is or is not called, selected model/effort/role, alternatives or reuse, and conditions for reconsideration. Record actual expert contributions, adopted/rejected conclusions and remaining uncertainty. Keep entries concise and do not repeat unchanged decisions on every call. Do not treat the number of agents or use of a particular model as success.
- When a planned model or spawning capability is unavailable, report the limitation and reassess with permitted alternatives. If needed expertise or independent verification cannot be arranged, report the blocker and stop the affected work before claiming completion or opening a PR. Do not silently bypass approvals or quality gates.

### 7.3 Task assignment and communication

- Give each agent a concrete objective, scope and owned files or subsystem, allowed operations, relevant context and constraints, acceptance criteria, and expected evidence. Carry forward sections 2–6 and 8 as applicable, including approval requirements, even when starting a fresh context.
- Prefer focused, independent read-only investigations in parallel where they add value. Give concurrent implementers non-overlapping write ownership; coordinate shared-file or dependent changes explicitly. Do not duplicate an investigation without a reason.
- Choose context inheritance deliberately using supported runtime options. When specifying a model or reasoning effort, use a compatible inheritance mode; pass essential requirements explicitly instead of assuming full history or tool outputs will be inherited.
- Allow direct agent-to-agent communication across levels or between siblings for relevant findings, questions and dependency handoffs. Send concise delta reports: issue IDs, new evidence, changed status, blockers, decisions and references; do not resend unchanged context or bulk transcripts. Report decisions, conflicts, scope changes and blockers to the responsible lead; direct messaging does not change authority or approval boundaries.
- Keep active agents within actual runtime concurrency and depth limits and any maintainer-imposed cap. Avoid occupying all slots with waiting coordinators. Use smaller batches, direct assignments or reuse completed agents if supported. Do not assume simultaneous capacity from successful nested spawning.
- Reuse relevant contexts for follow-up work when supported, but preserve verifier independence. Stop unnecessary tasks and avoid unbounded recursive spawning or repeated retries without new evidence.

### 7.4 Execution and quality gates

1. Record the maintainer's request and constraints; establish scope, risk, acceptance criteria and initial allocation. Preserve the full requested scope.
2. Discover and triage findings before expensive reproduction or edits. Use stable issue IDs and evidence, impact, confidence and proposed checks. Deduplicate, prioritize learning-record integrity and major user-visible failures, and retain rejected/deferred findings with reasons. Distinguish static evidence, isolated reproduction, end-to-end reproduction and unverified claims.
3. Apply the small/large change rules in section 6 before implementation. A behavior-changing bug fix is not automatically small just because few files are involved. For large changes or uncertainty about deliberate behavior, wait for the maintainer's approval. Assign explicit write ownership; preserve unrelated work. Report changed files, reasons, evidence and limitations.
4. Progressively verify important failure paths and regression boundaries. Use representative checks for lower-risk findings and expand when evidence, risk or acceptance criteria warrant it. An independent verifier checks the actual diff and requirements. Assign one owner for shared baseline tests per relevant revision; reuse valid evidence for the same unchanged inputs, rerun affected checks after changes, and do not repeatedly install or rebuild without a reason. Run all baseline and applicable change-scoped commands in section 4 on the final PR candidate before opening a PR; check screenshots and both themes for UI changes. For stateful changes, identify state owners, transitions and cleanup responsibilities; cover normal, boundary, forced exit, asynchronous refresh, and restoration paths as applicable, including nested dialogs, visibility changes, stale timers, repeated inputs and lost focus. Include counterexamples and negative tests, not only successful normal paths. Explicitly mark excluded cases and their residual risk. Reuse deterministic test evidence to reduce repeated manual work without waiving independent review. Record actual commands, outcomes, failures and anything not run. An unsupported assertion or a skipped check is not a pass.
5. The Orchestrator resolves findings or requests scoped corrections. If repeated attempts fail without new evidence, reassess the method, scope, or need for an Expert rather than looping. End when scope and acceptance criteria are covered, important claims and required checks are verified, and remaining risks are recorded. If not, report partial or blocked work. Do not confuse absence of a discovered bug with coverage.
6. An authorized agent creates the commit and PR as applicable, following section 8. The Orchestrator reports results, unresolved issues, and any decisions needed from the maintainer. Never merge without the explicit numbered approval in section 8.

### 7.5 Context management

Minimize total work and usage, not just the size of the active context. Avoid unnecessary compaction, repeated summaries, duplicate reads and loss of important constraints. The following thresholds are provisional operating guidelines, not measured optima or runtime configuration.

- For new delegated tasks, prefer `fork_turns: "none"` when supported. Brief agents with the objective, owned scope, required constraints, approvals, relevant decisions, references and acceptance criteria. Use limited inheritance or an existing agent for closely related follow-up work when it avoids rediscovery; do not inherit all turns by default. Keep independent verification free of the implementer's conclusions where practical.
- Read relevant sections and search narrowly before requesting entire files. Limit tool output to useful evidence; summarize successful checks with the command and outcome, and retain relevant failure details and references. Do not hide failures, truncate away decisive evidence, or send complete logs routinely. Send the responsible lead conclusions, evidence and references rather than bulk transcripts.
- Maintain role-specific working context: Orchestrator keeps requirements, approvals, plans, decisions, risks, status and decisive evidence; Experts keep their assigned questions, assumptions and supporting evidence; Directors keep their work-package dependencies; Staff keep their assigned scope; verifiers keep requirements, actual diff and verification evidence.

When the runtime exposes reliable active context usage, apply the following per agent, using the runtime's usable context window as the denominator, not cumulative token usage or account quota:

| Usage | Mode | Action |
| --- | --- | --- |
| Below 50% | NORMAL | Work normally with focused inputs. |
| 50% to below 65% | ECONOMY | Restrict new tool output and duplicate reads; retrieve only relevant evidence. |
| 65% to below 80% | PREPARE | Update the working-state checkpoint at a safe boundary; evaluate whether continued work, compaction or handoff is more efficient. |
| 80% or above | COMPACT | Before starting another large work unit, prioritize a checkpoint and a supported compaction or focused handoff if needed. Do not interrupt a critical operation or repeatedly compact merely to cross a threshold. |

Respect the runtime's own limits and automatic compaction. Do not invent usage percentages, tool availability or successful compaction. If usage is unavailable, use task boundaries, growing output, repeated rediscovery and runtime warnings as qualitative signals. If manual compaction is unavailable, continue with focused inputs or arrange a fresh permitted agent and a concise handoff; report a blocker if safe continuation is impossible. Do not search repeatedly for unsupported mechanisms. Do not change compaction settings or install hooks until their support and effectiveness have been tested in the target environment.

For substantial or multi-agent tasks, keep concise working-state files under `.agent-state/<task-id>/` (local, Git-ignored, never committed or included in a PR). Create only the files needed: `brief.md` for requirements, exact constraints and approval state; `decisions.md` for decisions and reasons; `progress.md` for completed work, current state and blockers; `tasks.json` for ownership and status when useful; and `reports/` for scoped findings and verification. Use a unique task ID and separate report files; designate one writer per shared state file. The responsible lead ensures checkpoints are updated, delegating file writes as appropriate. Do not assume local files survive across isolated workspaces or sessions; verify access and provide an explicit handoff when needed. Do not store secrets or unnecessary personal data. Keep checkpoints short, reference source files and revisions, and update at milestones or before compaction/handoff rather than rewriting them each turn.

After compaction, a new context or handoff, re-read applicable AGENTS.md rules and the authoritative requirements/approval record; verify current working tree, task ownership and outstanding checks before resuming. Preserve exact prohibitions and approvals, including FSRS and storage restrictions, Luna prohibition and merge authority. Astra is permitted in all roles under section 7.2; do not reintroduce the obsolete Staff prohibition from older checkpoints. Missing or uncertain approvals remain ungranted. Treat checkpoint summaries as aids, not replacements for authoritative instructions.

For substantial or multi-agent tasks, retain a compact event ledger of available start/stop/resume timestamps, assigned models/efforts, scope and revisions, evidence-producing actions, actual additional contributions, failed/repeated work, approval request/receipt times, known waiting intervals and model/tool calls during waits, and user-observed usage windows when supplied. Avoid unnecessary polling or model calls while blocked on approval; use only independent authorized work when useful, and do not bypass approval gates. Mark unavailable measurements as unknown. Distinguish elapsed intervals from total labor and subscription-quota points from token metrics; do not require exporting full conversations or secrets. Evaluate changes to this policy using comparable tasks, commits, models and reasoning effort. Record available context and token metrics (cached and uncached separately where exposed), usage quota, compaction events, time, verification outcomes, constraint violations and repeated work. Do not equate API price with subscription quota or claim savings from unmeasured data. Prefer the policy that maintains quality and constraints while reducing actual consumption.

## 8. Pull requests

- One theme per PR.
- State in the body the exact candidate revision, baseline and applicable change-scoped checks from section 4, independent verification evidence, screenshots for UI changes, and remaining unverified cases.
- Never merge. The maintainer merges, and only by saying "PR #N をマージして" with the number.
