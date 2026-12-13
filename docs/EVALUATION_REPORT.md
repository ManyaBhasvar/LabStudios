# Round 2 reliability hardening — working report

Date: 13 December 2026 (Asia/Calcutta). This is an implementation-in-progress report, not a release acceptance or production retest certificate.

## Repository and preserved evidence

Preflight found local `main` and remote `origin/main` at `7ef2c3fe46950e8cd44b85cd3aa06cfcd97d85cf`, newer than the previously cited `67ccbdc`. Nothing was staged. Substantial relevant unfinished changes were already present, alongside unrelated `.env.example`, `components.json`, and `src/lib/{client,middleware,server}.ts` changes. An initial private patch backup was saved outside the repository before editing. No reset, stash, broad staging, migration, dependency installation, or resource-limit increase was used.

Read the eleven-page independent PDF, visually inspected its run/deliverable evidence page, and inspected every nonempty cell of both XLSX files with ExcelJS. The supplied originals were located in Downloads under names without `(1)` and remain unchanged:

| Historical evidence | SHA-256 |
| --- | --- |
| Dynamic-Agent-Studio-Independent-QA-Round-2.pdf | FD1A8CFB6E1ADF547CD19064DC6F859090C68527C71EEC4426AF0E297721D28C |
| QA-Round-2-Course-Research.xlsx | 27D6FC336A0B9C4EE8AA9D574CC020A9A3D349CEF4607CFB653228DE4C34E60E |
| QA-Round-2-Scholarship-Results.xlsx | A824790E14D6A27874E03EB7F35C6A03D3D0594290B88C1E4CE7F91B0C988FE4 |

The course workbook has one Codecademy course row. The scholarship workbook has two secondary-source leads, unsupported positive education/score fits, missing income, a yearless MYSY deadline, and no relevance legend. These remain historical failures; their cells were not corrected retrospectively.

## Confirmed causes and implementation

| Defect | Confirmed cause | Working correction and verification state |
| --- | --- | --- |
| R2-01 | The committed generic completion path checked storage/format/tool success. Custom success criteria were explicitly nonrequired and unverified; no objective count or actual entity/evidence gate existed. | Shared verification reads stored XLSX cells or Markdown content. Requirements derive from original run request and immutable definition, independently of task analysis and replanning. Distinct counts, supported constraints, source/entity identity, source retrieval, required fields, output format, and unresolved mandatory prose contribute required criteria. Unknown configured requirements block full completion. Deterministic matrix passes. Production retest pending. |
| R2-07 | The finish decision's summary was persisted as a completion event without reconciliation to deliverable counts. | Terminal summaries use verified counts and preserve unresolved findings. Unsupported proposed counts block verification. Partial summaries exclude unsupported entity names from the verified-name list. Production retest pending. |
| R2-02 | The deterministic eligibility helpers were not authoritative in the runtime `generate_spreadsheet` path; model-authored cells could bypass them. | Runtime scholarship proposals are rebuilt by the existing findings, eligibility, source, deadline, ranking, and workbook engines before storage. Current school status is separated from completed qualifying exams and degree admission. Future study interests cannot satisfy present stream/admission requirements. Score scales remain incompatible unless equal. Missing income stays null/unknown. |
| R2-05 | Secondary excerpts and model-authored cell strings could assert positive hard eligibility without trusted evaluation. | Positive conditions require retrieved authoritative, entity-associated evidence. Unsupported/secondary conditions become review/unknown; matching reasons are cleared. Persisted structured generation records can be re-evaluated and compared against all three worksheet contents. Important omitted demographic/financial restrictions are treated conservatively. No demographic fields or sensitive inference added. |
| R2-03 | The previous fingerprint included evidence/artifact IDs, and retries/replanning could repeat assessment without substantive content change. | Fingerprint uses authorized source content and parsed artifact content, deduplicates duplicate observations/artifacts, and excludes IDs/retrieval timestamps. Completion correction plans use existing server findings without an extra model replan call. Unchanged finish proposals settle after one bounded correction opportunity. New evidence/content/user clarification permits reassessment. |
| R2-04 | Production model-authored ranking cells bypassed the deterministic builder and lacked a legend. | Existing ranking engine supplies scores. Existing three-sheet workbook gains an explicit sorting-only legend; adapter excludes it from scholarship counting and detects missing explanations. |
| R2-06 | Studio had a native unload handler and explicit Workspace-entry dialog, but ordinary sidebar navigation bypassed the editor guard. The pre-existing guard draft is not registered by Studio and currently fails lint. | Frontend correction/reproduction pending the UI instruction paths the user elected to provide. No frontend changes made in this continuation. |
| R2-08 | WorkspaceHeader displays the mutable agent's definition version. Execution already uses an immutable snapshot, and the run read model already derives `agentDefinitionVersion` from that snapshot. | Strengthened the immutable-snapshot regression: editing the mutable definition to v2 and reopening the run retains snapshot v1 (targeted test passed). Header presentation correction and its UI regression remain pending the supplied frontend instruction paths. |

Authoritative reference investigation: [GEC Surat guidance](https://www.gecsurat.ac.in/facilities/scholarship) conflicts with the QA workbook's school/percentage/income claims. Search indexing exposed the official [MYSY FAQ](https://mysy.guj.nic.in/Noticeboard/FAQs.pdf) and [2024–25 instructions](https://mysy.guj.nic.in/Noticeboard/Important%20instruction%20-%202024-25.pdf), including qualifying admission/exam distinctions. Direct access to the portal/PDFs failed through the research tool. The older indexed instructions are not evidence of the current application cycle. No scheme-specific thresholds, deadlines, demonstration results, or MYSY rules were hardcoded into the application.

## Regression evidence

`tests/unit/verification/round2-objective.test.ts` exercises G01–G10 against actual ExcelJS XLSX bytes and Markdown bytes:

| Case | Verified behavior |
| --- | --- |
| G01 | One result fails a mandatory two-result objective and produces an honest partial summary. |
| G02 | Two distinct evidence-backed records can complete. |
| G03 | Duplicate rows count once. |
| G04 | An unsupported second entity is excluded. |
| G05 | Paid-only access cannot satisfy mandatory free access. |
| G06 | Missing mandatory values remain unresolved. |
| G07 | A short report has no invented quantity. |
| G08 | A free preference permits paid alternatives. |
| G09 | The shared path verifies a separate database comparison domain. |
| G10 | A proposed two-result summary cannot override one verified result. |

Additional cases cover exact/minimum/range/upper-bound parsing, unrelated grade/score/time/version numerals, disabled source-reading capabilities, unresolved arbitrary configured criteria, provider-host identity collisions, and mandatory attributes unsupported by retrieved text.

`tests/unit/scholarship/round2-eligibility.test.ts` covers S-R2-01 through S-R2-11: school-only versus degree admission; ambiguous secondary descriptions; percentage/percentile mismatch; serialized missing income; conflicting authority; secondary-only hard conditions; unknown demographic restrictions; supported positive eligibility; tampered workbook eligibility/ranks; official URL without an established open window; and yearless deadlines. Yearless dates also reject an invented model ISO year, and conflicting raw/ISO dates require review. Tests use synthetic evidence, not live scholarship websites.

`tests/unit/verification/completion-progress.test.ts` checks identical evidence, duplicate IDs, timestamps, regenerated equivalent XLSX files, replan/wording changes, new source content, same-size artifact correction, user clarification, and owner/run isolation.

Existing tests were retained. Fixtures that previously expected completion from insufficient evidence were made evidence-complete while keeping their recovery/security assertions. The old structural verification test now explicitly requires an unresolved natural-language criterion to block full verification. The scholarship worksheet row assertion includes the new legend while preserving four actual records.

## Actual command results so far

| Check | Observed result |
| --- | --- |
| `npm run typecheck` | Passed. |
| `npm test` | Latest recorded full run: 35 files, 207/207 tests passed. |
| `npm run test:evaluation` | 11/11 passed. |
| `npm run test:integration` | Initial two five-second timeouts. Explicit test-runner timeout rerun passed 2/2 in 2.60s. Application budgets unchanged. |
| `test:integration:artifacts` | Passed 1/1; private upload/download and actual XLSX parsing. |
| `test:integration:orchestrator` | Passed 1/1 after strengthening the fixture source identity and structural criterion. Latest recorded duration 29.27s. |
| `test:integration:recovery` | Passed 1/1 after adding a genuine fixture source-read step and supported level field; search remains unrepeated. Latest recorded duration 27.17s. |
| `test:integration:verification-safety` | Passed 1/1; approvals/rejection/replay and fabricated-excerpt checks retained. |
| `test:integration:scholarship` | Initial 30s timeout; a subsequent run exposed the newly required legend row. Updated exact row/legend assertions passed 1/1 in 25.55s. |
| `test:integration:agent-studio` | Passed 1/1, including immutable snapshot behavior. |
| `test:integration:run-workspace` | Passed 1/1. |
| `test:integration:approvals-artifacts-history` | Initial connection failure, then unresolved-prose fixture failure. With a supported deliverable criterion, all original safety/history assertions passed 1/1 in 28.49s. |
| `npm run build` | Final backend pass after the deadline and evidence edits: passed, 17 generated pages, all listed app/API routes. A release build after the pending frontend edits will still be required. |
| `npm run test:e2e` | Full run: 10/12 passed; two Studio tests hit 30s limits under parallel dev compilation. Targeted Studio rerun with one worker and a 60s test-runner timeout passed 2/2. No assertions disabled. This is not a claim of a single clean 12/12 run. |
| `npm run lint` | Blocked by pre-existing `react-hooks/refs` error in `unsaved-navigation-context.tsx:94`. Frontend work awaits user-supplied resources. |
| `npx impeccable detect src/` | Exit 0, 279 files, regex-only scan. Parsed-page contrast/tiny-text checks did not run; this is not a complete accessibility certification. |

Final backend pass at approximately 14:51–14:52 IST reconfirmed typecheck, 207/207 unit tests, 11/11 evaluations, and production build. Scoped backend ESLint passed. Full lint still fails solely in the untouched pre-existing navigation guard draft. `git diff --check` passed, the staged diff is empty, and local/remote HEAD and all three original QA evidence hashes were reconfirmed unchanged.

## Completion-loop metrics

Historical independent production result: three rejections in approximately 26 seconds, one replan, no new accepted primary evidence or meaningful artifact change; earlier reported baseline was five rejections in approximately 63 seconds.

Current deterministic scholarship loop fixture: two rejected proposals, one `plan_revised` event, zero model-assisted replan calls, five decision calls, seven total model calls, three completed tool calls, and honest `partially_completed` with preserved private artifact and verification report. These are controlled fixture counts, not a new production latency measurement. No resource limits were raised.

## Scope and outstanding acceptance items

Implementation files concern shared verification/artifact inspection, existing orchestrator/replanner completion paths, existing scholarship evaluation/workbook authority, and minimal schema/profile decoding needed to use them. Regression fixture changes keep existing safety/recovery tests relevant under the stricter contract. Documentation updates preserve the earlier reports. Existing layout/navigation changes, `.env.example`, `components.json`, and unrelated `src/lib` files remain pre-existing user work.

No new providers, tools, formats, templates, workers, databases, authentication systems, analytics, dependencies, migrations, or public testing bypasses were introduced. Private downloads, owner checks, immutable snapshots, pause settlement, leases, approval enforcement, and budgets remain in place. A release-specific staged-diff/security audit has not occurred because nothing is staged.

| Requested final-report item | Current disposition |
| --- | --- |
| Executive summary / architecture / G01–G10 / S-R2-01–11 / summaries / eligibility / rankings / loop metrics | Working implementation and actual evidence above; production validation pending. |
| R2-06 navigation / R2-08 historical header | Pending frontend resource paths, implementation, and targeted UI regressions. |
| Actual live custom-agent execution / live scholarship execution / new downloaded production workbook validation | Not performed against this uncommitted revision. Historical QA originals and fixture/private-integration workbooks were inspected. |
| Prior QA preservation | Unit pause/recovery checks, Workspace/History integration and existing QA Playwright regression passed during this work. Final release retest still required. |
| Git commit / remote push / Vercel revision | No new commit, push, or deployment. Current local/remote base remains `7ef2c3f`; no new deployment identifier claimed. |
| Remaining limitations | Conservative finite parsing and literal evidence checks do not establish universal semantic truth. Unparsed requirements and unsupported authority remain unresolved. Provider alias/identity ambiguity may yield honest partial results. Full parsed-page accessibility and clean final E2E run pending. |
| P0/P1 release disposition | Round 2 is not closed. Deterministic fixes are not production acceptance; no claim of zero unresolved release blockers is made. |
| Checkpoint 15 | Human validation remains incomplete; no genuine participant evidence was collected. Checkpoint 16 not started. |
| Round 3 readiness | Not yet ready: complete UI fixes, final checks/audit, selective commit/push, verified production deployment, and one fresh bounded workflow per agent type. |


## Release packaging approved — 13 December 2026

The user subsequently requested committing and deploying the verified changes. This release packages the backend objective/evidence, summary, scholarship workbook, and completion-progress fixes. The unfinished navigation draft and historical-header presentation changes are excluded, together with unrelated environment/configuration/library files; R2-06/R2-08 presentation follow-ups remain open.

A separate Git checkout was installed from the unchanged lockfile and validated independently of those excluded working-tree changes. The release checkout passes full ESLint, typecheck after Next.js generated its route types, 209 unit tests, 11 evaluations, and the production build. The additional cases cover a standalone mandatory free-access clause and a mandatory condition inside a criterion beginning with “Prefer”. The full Playwright suite passed 12/12 in 45.9 seconds against `next start` with two workers and a 60-second test-runner timeout. The preceding dev-server rerun was interrupted after repeated Google Fonts network timeouts; no application limits or assertions were relaxed. Earlier command failures above remain historical evidence.

Selective staging contains 34 relevant source/test/documentation files, no dependency/lockfile changes, no credentials or private artifacts, and excludes all unfinished layout/navigation files. A credential-pattern scan found no matches. The original three QA evidence hashes remain unchanged. GitHub’s existing Vercel integration is the deployment mechanism; its status will be checked against the exact pushed commit. Full live production research workflows and Round 3 acceptance are separate from these release packaging checks and are not certified by this note.


## Verified deployment and bounded production attempts — 13 December 2026

Backend release commit `94f8d4c00b8520c818028a409aa52951fa1b2af4` was committed and pushed to `origin/main`. GitHub’s Vercel check reported success for that exact SHA: [deployment 7UMFRarj9panYu9kjJ921d7oz3cV](https://vercel.com/bhavsarmanya0701-2893s-projects/dynamic-agent-studio/7UMFRarj9panYu9kjJ921d7oz3cV). The production homepage returned HTTP 200 with the application identity. `/api/health` returned HTTP 200 and `healthy`, database `connected`, schema `ready`, at `2026-12-13T09:36:35.727Z`.

Two bounded workflows were then created through the actual production Studio/template UI in one fresh signed demo browser context, using normal permissions and no fixture injection or bypass:

| Workflow | Run ID | Observed outcome | Tool/model calls | Artifact/download |
| --- | --- | --- | --- | --- |
| Custom course research, two evidence-backed free beginner self-paced JavaScript results | e8fa6dd9-4e92-439a-bd5a-9ddc757b2c51 | `paused` after approximately 45.1s; AI provider service temporarily unavailable | 3 tool calls, 5 logical model calls | None generated; download not validated |
| Scholarship research, saved fictional Class 11 Science Gujarat profile, 90%, income unknown | 9117bb76-ed70-4c80-9122-225abd7d90e4 | `paused` after approximately 67.0s; AI provider service temporarily unavailable | 5 tool calls, 7 logical model calls | None generated; download not validated |

The scholarship attempt also recorded invalid model-proposed spreadsheet arguments (nested rules/rows supplied as strings), which were rejected by schema validation. Neither paused run was represented as completed. Both remain preserved for ordinary recovery; no repeated task restarts or artificial resource increases were used. These attempts do not establish live workbook correctness, and full Round 3 acceptance remains open. Private screenshots and execution JSON were kept outside the tracked release.

A final parsing review added a focused correction and regression: uppercase source/column labels such as `URLs` must not be inferred as additional research topic names. The updated deterministic suite passes 210/210 tests; release lint, build, and generated-type typecheck are checked independently of the unfinished local navigation draft. This follow-up changes shared requirement parsing and documents actual release evidence; it does not claim that provider-dependent end-to-end verification or pending R2-06/R2-08 UI work is complete.


## Round 2 UI, tool-schema & live production retest results — 13 December 2026

Following commits `8db79ed` (R2-06 Studio unsaved-navigation guard, R2-08 historical `Snapshot v1` vs `Current agent v2` distinction, `round2-ui-regressions.spec.ts`) and `e0300b7` (Gemini FSM schema normalization fix + `genericSpreadsheetInputSchema` / `sanitizeToolParametersForAgent` for non-scholarship spreadsheet formatting), Vercel production deployment `dpl_BRUyLL55pWYVh3yYtJHhn78XNbd3` (`https://dynamic-agent-studio.vercel.app`) was evaluated end-to-end across two separate fresh signed demo sessions:

### Live Production Retest Matrix (`dpl_BRUyLL55pWYVh3yYtJHhn78XNbd3`)

| Workflow | Agent & Run ID | Observed Terminal Outcome | Execution & Loop Metrics | Artifact & Cell Inspection |
| --- | --- | --- | --- | --- |
| Custom `Course Research Assistant` (R2-01, R2-06, R2-07, R2-08) | Agent `4c814fcc-ce0c-40b0-916e-132eeaef12ab`<br>Run `ec8171bb-3c50-4cae-ab7b-93e9ef445b36` | `partially_completed` (`1m 39s`); refused false `Completed` because `Fork JavaScript - Self Paced` lacked `read_webpage` retrieval (`claim_unverified`) and mandatory attributes were unverified; UI `Run Summary` accurately stated `0 verified distinct result(s)` shortfall | `totalSteps: 6`, `totalToolCalls: 5`, `modelCalls: 9`, `totalTokens: 19,430`, `completion_rejected: 1`, `replanCount: 0`; R2-06 preserved dirty draft `"Course Research Assistant"` on sidebar nav `Keep Editing`; R2-08 displayed `Snapshot v1` + `Current agent v2` after v2 edit | Downloaded `javascript_courses_comparison.xlsx` (`artifactId: 132d5fdb-d0a0-4805-903a-c2d5fb130f10`, `7,057` bytes); ExcelJS confirmed `Course Comparison` (`3` rows: header + 2 rows) |
| Flagship `Scholarship Discovery Agent` (Class 11 Science Gujarat, `90%`, income unknown) | Agent `4a4888dd-9f68-4aaf-b6b6-bb8f3a91f324`<br>Run `bd376217-2dac-4d08-8220-ab0ae5c4ad97` | `partially_completed`; retrieved `https://gssp.gujarat.gov.in/` (`2,095` chars); verified deterministic loop termination after `2` identical rejections and `1` zero-model deterministic server replan | `totalSteps: 6`, `totalToolCalls: 4`, `modelCalls: 9`, `totalTokens: 31,835`, `completion_rejected: 2` (`verificationFingerprint: 145ababf8b8c`), `replanCount: 1` (`usedModel: false`), `loop_detected: 1` | Stored & inspected `scholarship-discovery-results.xlsx` (`artifactId: c4613a62-9573-4006-892d-c3fae635e102`, `10,097` bytes) across all 3 sheets via ExcelJS |

### Live Scholarship Workbook Validation (`c4613a62-9573-4006-892d-c3fae635e102`)

- **Sheet 1 (`Scholarship Shortlist`, `4` rows):** Contains `Digital Gujarat Post-Matric Scholarship Schemes` (Official Government Portal, Availability `Unknown`, Eligibility `Unknown`, deterministic `Relevance Rank = 28`, `Requires Review (Retrieved Source; Excerpt Unconfirmed)`), `National Scholarship Portal (NSP) Schemes` (Official Government Portal, Availability `Unknown`, Eligibility `Unknown`, deterministic `Relevance Rank = 23`, `Unverified (Discovery Snippet Only)`), and final row `Legend / Note: Relevance Rank (0-100) is a sorting and research-prioritization metric. It is not a probability of eligibility, award acceptance, or current application availability.`
- **Sheet 2 (`Eligibility Analysis`, `3` rows):** Conservative `REQUIRES REVIEW` / `UNKNOWN` cells across `Education Level Fit`, `Geography Fit`, `Academic Score Fit`, `Stream / Field Fit`, and `Financial Need Fit` with zero fabricated `"Fit"` claims.
- **Sheet 3 (`Sources & Verification`, `3` rows):** Matching source provenance and `Evidence Status` explaining unconfirmed excerpt (`gssp.gujarat.gov.in`) and snippet-only status (`scholarships.gov.in`).

### Recorded Operational Notes

- During the live `customAgent` browser session (`ec8171bb`), Playwright recorded transient `ERR_NETWORK_CHANGED` console events and one React `#418` hydration error (`pageErrors`).
- In `live_round2_retest.mjs` for `bd376217`, the History -> `Open Run` Playwright `.isVisible()` probe evaluated synchronously before SSR streaming completed (QA-03 History freshness passed deterministically in `tests/e2e/qa-regressions.spec.ts` `13/13` local Playwright run).
- All regression suites pass cleanly on final code commit `e0300b7`: `eslint` (`0` errors, `0` warnings), `tsc --noEmit` (`0` errors), `vitest run` (`35` files, `211/211`), `test:evaluation` (`1` file, `11/11`), `9/9` Supabase integration suites, `next build` (`17/17` routes), Playwright E2E (`13/13`), and `npx impeccable detect src/` (`279` files, regex static scan). Checkpoint 15 real-user validation remains incomplete.
