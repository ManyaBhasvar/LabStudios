# Round 4 Reliability Hardening Report

**Product:** LabStudio — Dynamic AI Agent Studio
**Date:** 13 December 2026
**Branch:** `post-hackathon/round4-reliability-hardening` (local only)
**Base revision:** `c192a237fd410fe20025ef5c5fc39f258a0e5fe2`
**Submitted release under protection:** `59dd7a2` (application) and `b5b8c52` (documentation)

This report records only work performed and results observed in this session. It is
not a production acceptance certificate. Nothing was pushed, deployed or changed in
the submitted release, its Vercel deployment or its production alias.

---

## 1. Preserved evidence

The supplied independent QA files were read and hashed; their bytes are unchanged.

| Evidence | SHA-256 |
| --- | --- |
| `Dynamic-Agent-Studio-Independent-QA-Round-4.pdf` | `c31c0515ac80ee265f726abfa04f2d505b176a6fefd19e63030c555ed1201e97` |
| `QA-Round-4-Course-Research.xlsx` | `8ac4f1230a2ff8cfc9feec935fadf0823a5b93dcbfdd86e100a650973fd35513` |
| `QA-Round-4-Controlled-Report.md` | `aaafd4a8607f53a266032406200ddc31bb63b21f9b8b4ac4a7cb2a9810e0374c` |

The workbook was opened with ExcelJS. It has one `Courses Summary` sheet with seven
columns and two data rows. Both rows carry model-authored claims such as
"Verified via official ... pages", while the run's own verifier reported zero
qualifying verified rows. This contradiction is the CP20 defect.

## 2. Confirmed root causes

### R4-01 — Truncated synthesis ended the scholarship run

The observed failure path matches the implementation:

1. `GeminiProvider` maps the provider finish reason `MAX_TOKENS` to
   `AIProviderError("OUTPUT_TRUNCATED")` and returns no partial text.
2. `classifyExecutionFailure` previously mapped `OUTPUT_TRUNCATED` to
   `INVALID_MODEL_OUTPUT` together with invalid JSON, so provider output-token
   exhaustion was indistinguishable from a malformed response.
3. `selectRecoveryStrategy` had no case for that category, so it fell to the
   default branch: `return_partial_result` when committed work existed, otherwise
   `stop_with_failure`.
4. In `CoreAgentOrchestrator` the terminal status on that path was `failed` unless
   the category was `BUDGET_EXHAUSTED` or `CONTEXT_OVERFLOW`, even when evidence had
   been collected (six evidence records in the QA run).
5. No deterministic deliverable path existed, so research was lost with no file.

The provider limit was therefore the trigger, not the whole defect. The application
had no bounded recovery and no deterministic fallback after truncated synthesis.

### R4-02 / R3-05 — Affirmative verification wording

`src/core/verification/completion-verifier.ts` created the scholarship criterion with
the description "Scholarship objective quantities, verified open deadlines, eligibility
analysis, and primary source evidence **are satisfied**." while setting
`status: "unverified"`. The Inspector renders description and status separately, so an
unmet gate read as if it had passed.

### Residual parsing defect

Mandatory clause text kept duplicated separators (`free,,`), which surfaced in the
verifier's displayed requirement list.

### R4-03 / CP22 — Near-duplicate research

`computeActionFingerprint` normalizes JSON key order and whitespace only. Two
differently worded searches for the same missing fact therefore had different
fingerprints, and the loop detector could not recognise redundant intent.

## 3. Corrections implemented

### CP18 — Output-token-aware execution

- `src/core/recovery/classifier.ts`: new distinct `OUTPUT_TRUNCATED` failure category,
  retryable `false`. Output-token exhaustion is no longer merged with invalid JSON,
  schema failure, timeout or quota errors.
- `src/core/recovery/strategies.ts`: new `compact_completion_request` strategy. When
  budget remains it selects the bounded compact request; when recovery attempts are
  exhausted it returns an honest partial result.
- `src/core/recovery/output-truncation.ts` (new): one-attempt contract
  (`MAX_TRUNCATION_RECOVERY_ATTEMPTS = 1`), compact output budget (900 tokens),
  `isOutputTruncationError`, and `decideTruncationRecovery`, which refuses to run
  without usable evidence, without model budget or without deliverable authorization.
- `src/core/harness/orchestrator.ts`: the decision model call is wrapped. On a
  truncation error the orchestrator makes at most one compact corrective synthesis
  request, reusing the same resource governor reservation/reconciliation path and
  adding the usage counters instead of resetting them.

No truncated body is repaired, guessed or executed. Missing arguments are never
invented and schema validation is unchanged.

### CP19 — Deterministic fallback deliverable

- `src/core/scholarship/recovery-workbook.ts` (new):
  - `buildCompactSynthesisRequest` sends the intact objective plus a bounded excerpt
    list and explicitly forbids worksheet authoring.
  - `compactScholarshipSynthesisSchema` accepts only compact candidate facts and an
    `insufficient_evidence` outcome.
  - `compactCandidatesToExtractedRecords` converts candidates to the existing
    extracted-record contract with no deadline, no eligibility rules and unresolved
    notes marked.
  - `buildRecoveredScholarshipWorkbook` reuses the existing validated-findings,
    eligibility, deadline, source, dedup, ranking and workbook engines. With no
    trustworthy candidate identity it produces the existing honest
    "No qualifying scholarships verified" three-sheet workbook that lists only
    inspected sources with unknown classifications.
  - `computeRecoveryWorkbookInvocationId(runId)` gives a stable invocation identity so
    resume or repeated attempts cannot create duplicate artifacts.
- The orchestrator performs the compact synthesis, then builds the workbook through
  `ToolGateway` (authorization, safety policy, private storage and idempotency all
  still enforced), then calls the existing `evaluateCompletionWithVerification` and
  persists its report. The terminal status is `completed` only when that report
  passes; otherwise `partially_completed`. No file is ever marked `completed` merely
  because fallback generation produced bytes.

Fallback is limited to the scholarship workbook contract in this release. Generic
agents keep their existing failure path rather than receiving a column contract the
trusted builder cannot validate.

### CP20 — Authoritative row-level verification

- `src/core/verification/generic-spreadsheet-authority.ts` (new) replaces
  model-authored verification/evidence cells on generic research workbooks before
  storage. Labels are derived from the evidence ledger only:
  - `Unverified` when no source reference exists or the cited source was not retrieved,
  - `Requires Review` when the retrieved source does not establish the row's identity,
  - `Partially Verified` when it mentions the result but attribute-level support is not
    established.
  A model "Verified" label cannot survive. Entity name, URL and other columns are
  untouched. The orchestrator applies this only to non-scholarship
  `generate_spreadsheet` calls.

### CP21 — Consistent verification wording

- `SCHOLARSHIP_OBJECTIVE_CRITERION_LABEL` is a neutral criterion name; the result is
  carried by the existing status field (`unverified`, satisfied counts and reason).
- Generic criteria descriptions were changed from "Deliverable satisfies …" /
  "Results satisfy mandatory requirements: …" to neutral names.
- No status, count or reason logic changed; persisted reports, Inspector and History
  therefore read from the same object as before.

### CP22 — Semantic search repetition

- `computeSearchQueryKey` normalizes case, punctuation, filler words and plurals into
  an order-independent intent key.
- `LoopDetector` blocks a `web_search` call when two prior committed searches share the
  same intent key. A query that adds a missing attribute or a new entity has a
  different key and stays allowed; the first follow-up after one equivalent search is
  allowed. There is no same-domain restriction.

### Residual parsing

`normalizeClauseText` now collapses duplicated separators and strips dangling
punctuation, so `free,,` displays as `free` and `free,, beginner-friendly,` as
`free, beginner-friendly`. No clause is dropped.

## 4. Regression results (observed in this session)

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | exit 0 |
| `npm run lint` | exit 0 |
| `npm test` | 38 files, 262 tests passed (236 previous + 26 new) |
| `npm run test:evaluation` | 11/11 passed |
| `test:integration` (9 Supabase suites) | all passed (2+1+1+1+1+1+1+1+1) |
| `npm run build` | exit 0, 17 routes |
| `npx playwright test --workers=2 --timeout=60000` | 13/13 passed (1.1m) |

New coverage:

- `tests/unit/verification/round4-reliability.test.ts` (18 tests): output truncation
  classification, bounded recovery (O01–O03, O06–O08), fallback workbook construction
  (O04, O05), unknown scholarship eligibility (W07), authoritative workbook labels
  (W01, W03–W05, W08), neutral criterion label and clause normalization.
- `tests/unit/intelligence/search-repetition.test.ts` (8 tests): equivalence key,
  exact duplicate, reworded duplicate, different attribute, new entity, first
  follow-up allowance, empty history.

Not newly written, covered by existing preserved regressions: W02 (two fully verified
records complete) and W06 (duplicate entity counted once) are exercised by the existing
G02/G03 objective cases; O07 crash reconciliation is covered by the existing recovery
suite and by the stable invocation identity test.

## 5. Live verification status

No live provider run was performed in this session. A local run of this build uses the
same Supabase project and demo session used by the submitted production application, so
agents, runs and artifacts would be written to shared data. The assignment forbids
changing production data and asks that provider quota be preserved for judging, so the
bounded live cases were not executed. Provider-dependent behaviour after truncation is
therefore covered by deterministic fixtures only, not by a live Gemini run.

## 6. Human-validation protocol (CP23 — prepared, not executed)

No participant result is claimed. A reproducible protocol is defined so a consenting
participant can produce genuine evidence:

1. **Task:** same fictional profile (Class 11 Science, Gujarat, 90%, income unknown),
   same 836-character objective, same required three worksheets and evidence checks.
2. **Manual baseline:** search and read official sources, compile the same three tables,
   record start/end time including review and verification time.
3. **Agent-assisted:** template instantiation, run, Inspector review of evidence and
   verification, download and independent spot-check of two rows.
4. **Measures:** total duration (including review), verified results, tentative leads,
   supporting sources, unresolved requirements, deliverable quality, participant notes.
5. **Rules:** no fabricated durations; incomplete research is reported as incomplete,
   never as a successful time-to-completion benchmark.

## 7. Quality-assurance items not executed

CP24 viewport, keyboard, focus, reduced-motion, theme and cross-session checks were not
re-run beyond the existing Playwright suite (13/13, which includes 768×1024 and 390×844,
keyboard focus, reduced motion and cross-session isolation). Approval rejection, replay
prevention and protected deletion remain covered by the passing approvals integration
suite and E2E test. This is not an accessibility or security certification.

## 8. Remaining defects and limitations

1. Fallback deliverable construction exists only for the scholarship workbook contract;
   generic agents still end with the honest failure/partial path after truncation.
2. Live end-to-end proof after a real truncation is not available in this session.
3. `Required Columns`/attribute-level verification of generic rows remains partially
   supported; the new label refuses to overstate it rather than proving each attribute.
4. Search-intent blocking uses lexical normalization; semantically similar but lexically
   different queries are still allowed, as intended, at some resource cost.
5. The submitted `main`, its Vercel deployment and alias are unchanged; this branch is
   not published.

## 9. Release protection

- Working branch: `post-hackathon/round4-reliability-hardening`, created from `c192a23`.
- `main` and `origin/main` remain at `c192a237fd410fe20025ef5c5fc39f258a0e5fe2`.
- Nothing was pushed, deployed or aliased. Pre-existing unrelated working-tree files
  (`components.json`, `src/lib/{client,middleware,server}.ts`) remain untouched and
  unstaged.
