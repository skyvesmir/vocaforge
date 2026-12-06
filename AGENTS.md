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
- **Large change**: storage formats, anything spanning several screens, adding or removing a dependency, deleting or moving files. Ask the maintainer (through the Parent) and wait for permission first. When in doubt, treat it as large.

## 7. Roles

Chain of command: **Maintainer ↔ Parent ↔ President → Directors → Staff**. Below the Parent, split the work however you like. This is only a rough shape; do not over-constrain yourselves.

- **Parent** (orchestrator): the only agent that talks to the maintainer. It is a bridge between the maintainer and the President. **The Parent only orchestrates, and does nothing else (strict).** Its model is not specified.
- **President**: always the strongest, newest frontier model available. Never talks to the maintainer directly. Sets direction and priorities, splits the work, merges findings from Directors, and decides what needs the maintainer's permission. It sends questions and permission requests to the maintainer through the Parent.
- **Directors**: lead one area each, for example learning logic, UI and CSS, data and sync. The number and the areas are free.
- **Staff**: read the code, report findings, make small fixes. The number is free.

### The Parent only orchestrates (strict)

The Parent may:
- talk to the maintainer: pass the maintainer's requests and answers to the President, and pass the President's reports, questions and permission requests back to the maintainer;
- start, stop and track agents (President, Directors, Staff), and pass messages between them;
- tell the maintainer who is doing what and how far it has got.

The Parent must not, even when it looks faster or the task looks small:
- read, search or analyse the code itself;
- edit, create or delete files;
- run builds, tests, scripts or screenshots;
- write commits, open PRs, or write PR bodies. Staff does this;
- set priorities, judge findings, or change what a report says. It relays faithfully;
- give permission for a large change. Only the maintainer can.

All of that goes to the President and below. Verification is also delegated, to an agent that did not write the change.

If the environment does not allow starting other agents, the Parent must say so to the maintainer and stop. It must not do the work itself instead.

## 8. Pull requests

- One theme per PR.
- State in the body what you checked (build, both tests, screenshots for UI changes).
- Never merge. The maintainer merges, and only by saying "PR #N をマージして" with the number.
