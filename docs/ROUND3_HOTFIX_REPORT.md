# Round 3 Independent QA Hotfix Report

**Project:** Dynamic AI Agent Studio
**Date:** 13 December 2026
**Scope:** R3-01 to R3-06 only
**Base revision:** `898a709f47091f12cc31c0c3e8c6dbc6763840f3`

This report records only work performed and results observed in this session.
Historical QA evidence files were not modified.

---

## 1. R3-01 — Objective length inconsistency

**Observed defect:** a 740-character scholarship objective was accepted, executed and
then rejected with `Too big: expected string to have <=500 characters`.

**Actual root cause:** the public run boundary already accepted 4,000 characters
(`createRunSubmissionSchema`), but two model-facing schemas still capped the same
text at 500 characters:

- `src/core/harness/schemas.ts` — `taskAnalysisSchema.objective` and
  `taskAnalysisSchema.requiredOutcome`
- `src/core/harness/schemas.ts` — `agentPlanSchema.objective`

`AdaptiveReplanner` parses the original `userRequest` through `agentPlanSchema`
(for example `agentPlanSchema.parse({ objective: userRequest, ... })`). A long
accepted objective therefore failed during replanning/finalization, not at submit.

**Correction:**

- Added one authoritative `MAX_OBJECTIVE_CHARS = 4000` contract in
  `src/core/harness/schemas.ts`, with `MAX_SUMMARY_CHARS = 500` kept separate for
  genuine summaries.
- `agentPlanSchema.objective`, `taskAnalysisSchema.objective`,
  `taskAnalysisSchema.requiredOutcome` and `startRunInputSchema.userRequest` now use
  the shared constant.
- `src/lib/runs/schemas.ts` imports and re-exports the same constant, so the
  composer and the server count characters the same way.
- The original objective is still never truncated or replaced by a summary.

**Boundary tests** (`tests/unit/verification/round3-hotfix.test.ts`): 499, 500, 501,
740, 3,999 and 4,000 characters are accepted by the run schema, plan schema and task
analysis schema; 4,001 is rejected before execution. Unicode input uses the same
UTF-16 length semantics on client and server.

---

## 2. R3-02 — Contradictory verification results

**Actual cause:** the verification engine emitted a `verification_*` outcome event
before the scholarship adapter appended its semantic criterion. The persisted
report was corrected afterwards, but the earlier event kept an outdated count
(for example 3/3), which disagreed with the final persisted 3/4.

**Correction:**

- `src/core/verification/completion-verifier.ts` now re-emits the authoritative
  outcome after domain criteria are merged, with final counts and an explicit note
  that structural artifact checks are separate from semantic requirement checks.
- `src/components/harness-inspector/verification-panel.tsx` now:
  - labels the panel "Final Persisted Verification";
  - marks structural criteria (`required_artifact_*`, `xlsx_structure_integrity`,
    `objective_deliverable_format`) as "Preliminary structural";
  - lists unresolved required requirements explicitly.

No criterion was weakened and no green badge is shown for unmet requirements.

---

## 3. R3-03 — Knowledge-backed Markdown false negative

**Actual cause:** the generic verifier assumed web research or spreadsheet rows.
It counted Markdown sections, required retrieved webpages, and treated "supplied"
as a result characteristic. A correct two-record report therefore failed.

**Correction** (`src/core/verification/objective-verifier.ts`):

- Added a knowledge-backed evaluation path that is used only when:
  - the agent has `read_knowledge`,
  - the objective asks to reproduce supplied/provided records or knowledge,
  - the objective does not require official web evidence,
  - trusted records exist in the immutable knowledge snapshot or in authorized
    `read_knowledge` evidence.
- Records are parsed from `Key = Value` lines, list entries and Markdown tables.
  Table header rows, headings and explanatory prose are excluded.
- Each delivered record is verified as an entity–value association against the
  trusted value. Keyword presence alone never passes.
- Duplicate keys are counted once. Values that contradict the trusted value are
  `contradicted`. Extra claims not present in the trusted knowledge stay
  unresolved.
- Web evidence requirements remain enforced when the objective asks for them.

**Results:** M01 completed; M02 partially (record missing); M03 contradicted;
M04 duplicates counted once; M05 unsupported claim blocked; M06 web requirement
not satisfied by stored knowledge; M07 no invented numeric requirement; M08 list
and table formats verified; M09 no trusted knowledge means no knowledge-backed
completion.

---

## 4. R3-04 — Repeated malformed spreadsheet generation

**Actual cause:** the model had to author full nested worksheet structures, and
schema validation rejected the whole call for safe representation differences
(`eligibilityRules: null`, omitted `sheets`), causing repeated repair loops.

**Correction** (`src/core/scholarship/workbook-builder.ts`,
`src/core/harness/orchestrator.ts`):

- Added `normalizeScholarshipSpreadsheetArguments`, applied before schema
  validation for scholarship spreadsheet calls. It:
  - treats explicit `null` eligibility rules as "no verified conditions" (never
    as a match),
  - rebuilds omitted worksheet structure from validated structured records using
    the existing deterministic workbook builder,
  - leaves malformed rows, unknown fields and invented records to normal
    validation failure.
- `evaluateScholarshipWorkbookProposal` uses the same normalization, then rebuilds
  authoritative sheets in code. No new tool, format or budget was added.

Bounded retry and loop detection were not changed. Regression tests cover valid
minimal records, null eligibility, malformed rows, record limits, a record-only
proposal and deterministic three-sheet construction.

---

## 5. R3-05 — Requirement extraction and workbook evidence labels

**Correction** (`src/core/verification/objective-verifier.ts`):

- Topic keywords now exclude instruction verbs, adverbs and field labels
  (`Retrieve`, `Clearly`, `supplied`, `Provider`, `Source`, and similar), and
  clause text is normalized before residual mandatory clauses are recorded.
- Genuine entity names such as `PostgreSQL`, `MongoDB` and `JavaScript` are kept.
- A clause that cannot be evaluated deterministically stays unresolved instead of
  being dropped.

**Workbook evidence:** the deterministic scholarship builder already distinguishes
retrieved, partially verified, requires-review and unverified evidence, and
`null` eligibility from the model becomes unknown, not satisfied. The live run
below shows `Unknown`, `Secondary / Unverified Domain` and "requires authoritative
source verification" cells.

---

## 6. R3-06 — Accessible field labels

`src/components/studio/agent-identity.tsx` now:

- gives each control one explicit `aria-labelledby` label id,
- hides the required asterisk and the character counter from the accessible name.

Measured with a Chromium accessibility snapshot on `/studio/new`:

```
NAME COUNT: 1
DESC COUNT: 1
- textbox "Agent Name"
- textbox "Description"
```

---

## 7. Files changed

- `src/core/harness/schemas.ts`
- `src/lib/runs/schemas.ts`
- `src/core/harness/orchestrator.ts`
- `src/core/scholarship/workbook-builder.ts`
- `src/core/verification/objective-verifier.ts`
- `src/core/verification/completion-verifier.ts`
- `src/components/harness-inspector/verification-panel.tsx`
- `src/components/studio/agent-identity.tsx`
- `tests/unit/verification/round3-hotfix.test.ts` (new)

No backend module outside these defects was changed. No dependency, database,
security policy, provider, template or budget change was made.

---

## 8. Automated verification (observed)

| Check | Result |
| --- | --- |
| `npx next typegen` | exit 0 |
| `npm run lint` | exit 0 (0 errors) |
| `npm run typecheck` | exit 0 |
| `npm test` | 36 files / 236 tests passed |
| `npm run test:evaluation` | 11/11 passed |
| 9 Supabase integration suites | all passed |
| `npm run build` | exit 0, 17 routes |
| `npx playwright test` | 13/13 passed (1.1m) |

The new suite adds 25 focused regression tests for R3-01, R3-03, R3-04 and R3-05.

---

## 9. Bounded live verification (local application, real Gemini/Tavily/Supabase)

Run through the application's own session, agent, run and artifact APIs on the
locally built app (the browser form did not hydrate in the scripted session, so the
same public endpoints the UI calls were used directly).

**Acceptance A — controlled Markdown**

- Agent: `Round 3 Controlled Report` (`28cc1094-21a9-40de-be21-d8a2f0074379`)
- Run: `9daefd1f-ab51-457d-b907-4f2b2ccb2e16`
- Status: `completed`
- Verification: 7/7 required criteria verified
- Downloaded `report.md` (HTTP 200) contained exactly:

```
Alpha = blue.
Beta = green.
```

**Acceptance C — long scholarship objective**

- Agent: template instance `ffe825b0-1ed6-47e1-93d0-98b49b1e4da9`
- Run: `1f489ce4-c70b-42c9-9b34-c012fb9d3418`
- Objective length: 744 characters, preserved unchanged in the run record and the
  workspace read model; no `<=500` error occurred.
- Status: `partially_completed`
- Verification: 4 required criteria evaluated, 3 satisfied, 1 failed
  (`scholarship_objective_and_evidence`); structural workbook criteria verified
  separately.
- Downloaded `scholarship-discovery-results.xlsx` (10,434 bytes) with sheets
  `Scholarship Shortlist` (5 rows), `Eligibility Analysis` (4 rows) and
  `Sources & Verification` (4 rows).
- Shortlist rows kept honest labels: `Unknown` official URL, `Secondary /
  Unverified Domain`, unverified income, and unresolved deadline text.

The run did not find a verified currently open scholarship, and it did not claim
one. No live research task was restarted.

---

## 10. Remaining limitations

- Live acceptance used the application's documented HTTP interface, not a
  hydrated browser form. UI behaviour itself was covered by the Playwright suite.
- The controlled positive research case (Acceptance D) was not re-run live; early
  live QA evidence stays historical.
- Only one bounded live scholarship run was performed. Repeated malformed-call
  recovery is covered by deterministic tests, not by a live model run.
- Provider quota and availability can still pause live runs; the existing safe
  recovery is unchanged.
- The original QA evidence workbooks and Markdown were not modified.

## 11. Release recommendation

The deterministic release gate is satisfied for the changed modules and both
bounded live acceptance runs behaved correctly. The regression fixes are ready to
commit and deploy. Production acceptance still depends on provider availability at
the time of a live demonstration.
