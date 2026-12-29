# Changelog

## Unreleased

## 0.3.3 — 2026-12-29

- Upgrade the Pi Coding Agent and Pi AI runtime to 1.12.0. Keep Forge above Pi’s session and tool loop, validate the current and legacy system-prompt defaults, and preserve same-home session forks across Pi’s session-directory behavior change.
- Replace LinkeDOM with jsdom for bounded inert HTML/RSS parsing. Keep page scripts and remote subresources disabled, close each parser window, and suppress diagnostics originating from untrusted page styles.
- Resolve TypeBox from its actual package export. Audit development dependencies in CI and gate clean tarball installation on a production audit of the consumer lockfile.
- Align the Node.js engine declaration, doctor and installation guides with the runtime dependencies. Recommend Node 24 and keep Node 22.19 or newer within 22.x supported.
- Add regression coverage for session-history-root containment, inert page resources, and the upgraded Pi runtime. Update current-version documentation while preserving historical evaluation fingerprints.
- Add GitHub issue forms, a pull request template, automated dependency updates, and private vulnerability reporting. Publish the versioned changelog alongside the validated package and checksum.
- Pin workflow actions to reviewed commit hashes and disable persisted checkout credentials. Clarify the Chrome-based Web checks, the Forge/Pi boundary, and the difference between execution, evidence and acceptance in the architecture overview.
- Record the [Pylint rerun](docs/evaluations/pylint-live-2026-12-28.md) on `cc29c94`. Both patches passed official grading. Neither arm completed an accepted delivery. Retain both outcomes and unknown pricing.
- Focus Direct follow-ups on the original failing tests and environment. Keep unresolved failures visible after later passes. Omit clipped and compound commands from retry guidance.
- Tell SWE-bench agents that adding tests also violates the evaluation rule. Export integrity and completed acceptance separately, admit retained `bare-pi` runs for regrading and limit Actions artifacts to grading evidence without full sessions.
- Install Chinese fonts in Ubuntu browser and release jobs. Check a sample of rendered Chinese characters before capturing screenshots so repeated missing-glyph boxes fail the Web check.
- Write a passing Web smoke report only after the build, workspace and Direct delivery checks all succeed. Record the active stage on failure and reject reports left over from earlier attempts.
- Show a [read-only shipping example](docs/assets/delivery-example.png) and a direct link to the provider form when no model is available in a new Web chat. Preserve unsent text and attachments through setup, ignore late settings reads after closing the drawer and check the recorded example against Pi tool output in browser tests.
- Require Direct scenarios on both release platforms and a Web browser check on Ubuntu before publishing a tagged package. Check relative documentation paths in the final tarball and point source links to the checked-out commit without changing the source documents.
- Keep known failing Node cases open when a rerun skips them. Read TAP and spec summaries before interpreting test titles and logs, distinguish file wrappers from selected cases, and preserve native command errors and truncation in the Direct and review records.
- Show test-only changes, unattributed failures and missing per-file targets in Web Direct. Look for paired filenames and bounded relative static imports in JS and TS tests. Include the runtime lexer in the package.
- Allow a complete, fresh, unfiltered single-file Node result from trusted project verification to fill a missing target without requesting a duplicate model turn. Configured checks cannot clear a failed tool command. Add [target and discovery comparisons](docs/evaluations/direct-targets-2026-12-28.md) and desktop and mobile recheck coverage.
- Keep Web Direct test failures open until the same command target and filters pass. An unrelated test, a package script or a successful syntax check can no longer dismiss a different failure. Distinguish baseline failures from failures after a Shell edit when the Git observation is complete.
- Track passing test invocations against their own workspace versions, including projects without configured checks. Expose matched candidates, skipped tests and missing or stale results through `task.directEvidence` and `result.deliveryState`. Unresolved failures block delivery. Other gaps can finish with `needs_test_evidence` and remain unverified.
- Show files, Git changes, test targets, configured checks and the execution record on the Web delivery card. Allow an explicit Agent recheck of missing test evidence after configured checks pass. Preserve outstanding failures on adjacent rechecks and require restoration of archived or trashed sessions before continuing.
- Add `npm run test:direct` and browser coverage for the delivery card, with [reproducible results](docs/evaluations/direct-delivery-2026-12-27.md) from a scripted local provider. Refresh the Chinese and English quick starts with a shipping example and desktop and mobile screenshots.

## 0.3.2 — 2026-12-25

- Fix order-dependent `DirectEvidenceGate` false passes (`src/task/direct-evidence.ts`): retain unresolved test failures across subsequent unrelated passes, unknown outputs, or zero-test runs until the failing target or a broader suite passes.
- Invalidate stale Direct passing tests when shell commands modify workspace code after the last passing test (`src/web/session-extensions.ts`, `src/web/server.ts`), including shell-only edits without built-in `write`/`edit` calls.
- Fix TAP skipped-only false passes (`# tests 1 / # pass 0 / # fail 0 / # skipped 1`) and add Node 22/24 default spec-reporter (`ℹ tests / ℹ pass / ℹ fail / ℹ skipped`) recognition in `src/task/review-evidence.ts`.
- Fix silent false-green `web-ui-smoke` workflow (`set -o pipefail` + explicit `result.json` `passed === true` check) and post-navigation DOM readiness waits in `scripts/check-web-ui.mjs`.
- Add `sandbox` configuration schema to `forge-agent.schema.json`, clarify control-arm naming (`Forge without Direct extensions`, historical arm id `bare-pi`), and align even-sample median computation in `scripts/swebench-protocol.mjs`.

## 0.3.1 — 2026-12-24

- Remove always-on Direct `git log` discipline prompt bloat and make `run_affected_tests` opt-in while keeping event-driven edit diagnostics and `DirectEvidenceGate` active (`−37.3%` total request tokens and `−21.8%` P50 latency on the 3-repo SWE-bench comparison).
- Add Django `tests/runtests.py`, `unittest` fallback, `unittest_*.py` test discovery, `25,000`-file bounded discovery walk with subsystem prioritization, `projectRoot`-relative edit path normalization, and Git-tracked test symlink handling in `scripts/swebench-agent.mjs`.
- Record full Forge Direct vs disabled-Direct-extension comparison in `docs/evaluations/direct-vs-bare-pi-2026-12-24.md` and synchronize `README.en.md`.

## 0.3.0 — 2026-12-24

- Add `InspectReadGuard` (`src/task/inspect-guard.ts`, cutting `planned` total tokens by `61.6%` on unseen repos), zero-side-effect edit-time syntax diagnostics (`src/verification/edit-diagnostics.ts`), zero-config affected test discovery (`src/verification/test-discovery.ts`, `src/verification/auto-verify.ts`), `DirectEvidenceGate`, and optional Docker container sandbox (`src/tools/sandbox.ts`).
- Split `src/web/server.ts` routes and extensions (`routes-auth.ts`, `routes-workspace.ts`, `routes-extensions.ts`, `routes-settings.ts`, `session-extensions.ts`) and add dedicated `web-ui-smoke` browser CI workflow.

## 0.2.2 — 2026-12-23

- Extract Web HTTP utilities (`src/web/http.ts`) and model catalog/trust helpers (`src/web/model-catalog.ts`) out of `src/web/server.ts`, with unit tests in `tests/web-http.test.ts`.
- Add `node --check` verification for all `src/web/ui/*.js` modules to `scripts/check.mjs` (enforced across the 4-way CI matrix) and add Linux CI browser flags & exit diagnostics to `scripts/check-web-ui.mjs`.
- Tighten `doctor` Node.js minimum version enforcement (`>= 22.19.0`) and polish Web UI drawers, settings tab scrolling, slash menu positioning, `/help` focus, and tasks drawer backdrop overlay.
- Archive the legacy self-built prototype at Git tag `archive-prototype-v0.1`, format `src/**/*.ts` with Prettier, and streamline bilingual README documentation around the capabilities matrix and SWE-bench ablation results.

## 0.2.1 — 2026-11-16

- Freeze review-mechanism expansion after the final preregistered fixed four-patch × three-review experiment. Retain Flask 0/3 and Matplotlib 1/3 targeted findings, one related Nx2 block, both controls accepted 3/3, and two duration abstentions; driver blocks are not automatically target detections.
- Preserve original-image native preparation failures (0/4 attributable cases), all fingerprints and individual reviewer-call latency. Neither usable-boundary efficacy nor a universal theoretical ceiling is established. Keep Planned review experimental and adaptive default; no production review module, budget, result semantic or trust rule changes in this release qualification.
- Consolidate the bilingual README review scope and publish explicit review boundaries alongside the immutable historical evidence.
- Prepare GitHub tarball/checksum release and make the two fixed-candidate workflows select exactly one downloaded package independent of its version. No npm-registry publication or desktop installer.

- Observe individual reviewer requests through Pi hooks, with first-header/content timing, numeric-only checkpoints, censored cancellations/timeouts and separate successful/error latency distributions.
- Pair existing native baseline/candidate boundary evidence in review handoffs; reference only exact historical duplicates while preserving failed receipts and counts.
- Require evidence for claims that an input was already broken before a change; retain A/B/C/D, result semantics and all reviewer budgets.

- Add explicit compatibility-narrowing and pre-existing-test-regression review instructions; docstrings and predicted test updates do not authorize an exemption. Prompt compliance is measured separately from host enforcement.
- Recompute frozen-check discrimination from valid native receipts. An otherwise valid ready review becomes insufficient_evidence when all comparisons are identical; no new model call or result-semantic change.
- Preserve typed missing_execution provenance across normalization/recovery and expose run_required_tests with zero code-defect count.
- Preserve unresolved baseline attribution as an evidence blocker, retain its acceptance IDs and avoid spending repair retries on an inherited failure; keep typed missing-execution recovery distinct.
- Retain the preregistered compatibility replay and its unmet efficacy threshold, including targeted findings, misses, duration abstentions, accepted controls and failed engineering checks/rechecks. No new SWE-bench resolution gain is claimed.

- Supply field-specific schema diagnostics to the sole baseline-diagnosis format retry, keeping tools closed and strict schemas, turn and cost ceilings unchanged.

- Keep frozen expectations for explicitly retained checks with identical commands; audit ignored model rephrases instead of accepting them or adding model retries.

- Bind candidate behavior comparisons to complete pre-run and settled workspace stamps; changed, missing or unsettled versions remain unconfirmed, including restored calibrated records.

- Add diagnosis finding `valid_check` for passing, contract-supported boundary/regression checks; keep uncertain semantics `unconfirmed` and blocking. Persist implementation-start marker/phase and accepted correction/replacement-plan pairs as atomic task-state transitions, and prevent continued legacy postimplementation tasks from inventing a baseline. Fresh real-model evidence is reported separately under its own fingerprint; no new scores are asserted here.

- Add production pre-implementation calibration for new Planned Web changes with configured verification: execute frozen checks through the native parent Pi session, retain expected reproduction failures, and allow one fresh reader-only diagnosis of failed boundaries or incomplete baselines. Admit only source-quote-validated corrections preserving count, IDs, kinds, shells, request anchors and non-increasing timeouts; preserve originals and rerun replacements before implementation. Freeze design/baselines once implementation starts; explicit pre-implementation recovery requires the same workspace and shares a four-admission ceiling. Expose derived baseline/correction/comparison summaries without treating comparisons as concrete-defect proof or allowing static ready to override unavailable evidence. No new configuration keys, CLI task orchestration or changes to adaptive/read-only/unconfigured paths. Historical no-model diagnostic reports remain immutable and do not qualify this production code; fresh engineering/model evidence must be recorded separately.

- Publish the first offline frozen-check calibration: 18 native executions, identical inherited Flask failures, known Astropy/SymPy separation and an unavailable Matplotlib plan. Keep runtime convergence fixture evidence distinct from live-model quality.

- Treat the sole check-plan schema correction as finalization, using its reserved response allowance with tools closed. Scope wire-payload caps to Pi OpenAI Completions/Responses adapters, preserving other Providers and ordinary reviewer ceilings.

- Add no-model baseline/candidate calibration for pinned frozen upstream checks. Use separate offline containers and native Pi programmatic shell receipts; retain inherited failures, unavailable plans and integrity errors without labeling them defect catches.

- Close independent check-design collection on observed output/turn headroom as well as read count. Cap existing OpenAI-compatible output fields within unchanged local/parent hard budgets and keep stale tools closed across finalization/format correction. Native Pi fixture evidence is distinct from historical model-quality results.

- Retain original-image behavioral-gate qualification: both correct fixed candidates pass native checks in the revised run; invalid expectations/environment and design-budget stops do not qualify historical defect misses. Preserve the infrastructure attempt, first run and revised fingerprints separately.

- Bound independent check-design exploration with a notice after six native reads/searches and a ten-read collection window, leaving an opportunity for native Pi finalization with a structured plan or an explicit limitation, subject to unchanged hard budgets. Keep the 12-turn/three-minute ceiling unchanged; retain original-image budget-exhausted attempts separately.

- Add a manual four-case immutable upstream behavioral replay: original image/patch/snapshot/grading fingerprints, independent pre-patch design, native Pi checks, no repairs, hidden-label exclusion and retained failures. This prepares qualification of the new behavior gate without relabeling historical SWE-bench scores.

- Add independent pre-implementation behavioral check design and frozen native-Pi execution for Planned changes with configured verification. Preserve original-request anchors, reproduction/boundary cases, run IDs, native exit codes/output, workspace binding and recovery; missing/failed/stale checks cannot be replaced by model-ready. Keep commands inside existing Pi mode/trust/budget policy and retain unverified acceptance. Add typed review issue kinds so missing execution/environment/ambiguous expectations request evidence instead of being counted as source defects. No historical SWE-bench score is inherited.

- Retain 12 real read-only reviewer replays of four exact original SWE-bench candidates: all six reviews of officially failing Flask/Matplotlib patches are accepted, five officially passing-candidate reviews are accepted, and one Astropy review exceeds the five-minute limit after six turns. Preserve original labels, complete source/patch identities, native historical receipts, unknown pricing and six zero-review preparation failures; no product-policy or default-budget change and no new coding-resolution score.

- Retain one controlled real-model reviewer probe: a correct source change with explicitly required tests not run is blocked by the actual controller/reviewer path. Keep the syntax-only check, zero pre-decision test executions, later 3/3 test result, original missing-step-to-code-defects classification, fingerprints and pre-model startup failure separate. No product-policy change or general safety claim.

- Retain a 24-review real-model paired synthetic diagnostic: both prompts accept 6/6 correct and block 6/6 defective candidates, with no demonstrated decision gain and at most four turns. Preserve the pre-model oracle failure, unknown pricing, captured harness identity and distinction from unqualified upstream SWE-bench misses.


- Add a schema-validated insufficient_evidence review verdict and durable reviewStop reasons/actions across child/task persistence, API and UI. Distinguish reviewer/parent budget exhaustion, evidence gaps and concrete defects; normalize legacy evidence-only reviews without inventing bugs. Restore 24-turn/$4 standard limits, retaining 40-turn/$6 as explicit opt-in. Add public-entry-path and supported-shape counterexample guidance plus externally checked paired mechanism analogues; do not claim that prior Flask/Matplotlib misses or larger-budget quality gains are validated.


- Retain two separately fingerprinted real-model Astropy/SymPy regressions: both resolve 2/2, while delivered results are 1/2 then 2/2 after correcting an overly strict missing-reproduction rule. Preserve the first blocked correct patch, unknown costs and changed-sample limitations; the later automatic evidence-follow-up branch is covered separately by engineering regressions.

- Add one bounded parent-session evidence follow-up for an independent review with exact acceptance coverage, no concrete defects and unconfirmed evidence. Share `verifyRetries` with verification/code repairs, persist `reviewEvidenceRepairs` across continuation/restart, rerun verification and start a fresh reviewer, and retain unconfirmed IDs when evidence is still missing. Invalid coverage, unmet criteria, stale checks or exhausted allowances never enter this path.

- Increase the independent delivery reviewer from 5 minutes / 24 turns / 120 tools / 32,000 output tokens / $4 to a larger but bounded 8 minutes / 40 turns / 160 tools / 48,000 output tokens / $6. Keep ordinary child limits unchanged and preserve parent-budget precedence. Classify reviewer-local exhaustion as a structured attention state. Improve the historical command handoff with conservative test-result categories, failure and zero-test summaries, receipt prioritization, and per-implementation-attempt reset. Do not turn a missing model-proposed reproduction receipt into an automatic blocker when the patch and focused code evidence establish the behavior; keep that limitation in notes unless the user explicitly required the check. These changes improve evidence transfer without turning heuristic receipts into verification or claiming a model-quality gain.

- Add a strict Zod runtime schema for derived `task.result`, including the closed `modelReview` enum. `taskResult` and `publicTask` validate before returning API/SSE data, and unknown enum values fail regression tests instead of falling through to UI defaults.

- Align planned-no-review across the derived task result and Web renderer: it is `implemented_unverified` with `modelReview=not_applicable`, and the UI labels it as unverified. Give the unverified status a warning color instead of the success green, with regressions for both semantics and CSS.

- Separate product acceptance from execution lifecycle with a derived `implemented_unverified` result in task APIs/SSE and neutral Web delivery labels. Generic configured checks and model review cannot assert resolution; legacy completed execution remains compatible with queues and recovery.

- Keep SWE-bench official resolution and finished-but-unacceptable metrics unchanged while adding explicit resolution-claim counts and a null claim-error rate when no assessed claims exist. Export execution and acceptance separately; never relabel historical failures as a quality gain.

- Qualify the command-evidence repair on two fresh real-model SWE-bench executions: Astropy and SymPy both pass official grading and Forge delivery. Preserve the single Astropy repair and its high cost, exact model/package/harness identities, prior ablation and mixed-source local failure. Treat 2/2 as a purposive regression rather than a general quality claim.

- Publish the complete five-issue, three-repetition SWE-bench ablation with per-run fingerprints. Direct / evaluator-only planned-no-review / Planned resolve 9/15, 11/15 and 9/15, while correct completed deliveries are 9, 11 and 5. Retain the original Planned classification error and zero-model-call official regrading. Keep adaptive default; the independent reviewer shows no delivery benefit here and later fixes have no measured quality gain yet.

- Supply independent reviewers bounded historical native shell receipts from the current task’s latest implementation, retaining failures, excerpt hashes and omission counts without sharing thinking or dialogue. Mark the receipts as historical and unattested, keep current verification/acceptance gates and read-only permissions, omit apparent credentials, and remind reviewers that the model-authored ledger cannot narrow the original user goal. This repairs an observed evidence handoff gap; real-model quality gains are not yet measured.

- Separate structurally evidenced SWE-bench workflow failures from Provider/transport failures. Keep reviewer/parent budgets, unconfirmed gates, invalid review output and configured-check failures eligible for official patch grading. Add a keyless retained-patch regrading command/workflow that preserves the source report and model/package identity, fingerprints the new grader, and reports delivered acceptance plus resolved-but-not-completed without resampling models.

- Qualify Web completion as configured-command evidence, with independent **model** review reported separately and adaptive requirements explicitly unreviewed. Derive delivery-card checks from current verification evidence instead of a retained `validation=verified` flag; stale evidence and protected-path problems cannot appear as successful delivery. Preserve runtime verdicts and benchmark identities; this UI correction does not claim a coding-quality gain.

- Retain the first GitHub real-model SWE-bench attempt as an infrastructure failure after all three baseline/reference pairs passed but the Provider rejected GitHub runner IPs. Propagate Forge session errors into SWE-bench results, stop before grading empty patches on Provider/Forge execution errors, and classify those rows as unresolved infrastructure rather than model outcomes.

- Add a manual GitHub Actions real-model SWE-bench Lite workflow. It validates a selected frozen three-task subset, runs one configurable Forge arm in isolated Docker containers, and publishes official resolution beside Forge completion, acceptance, false-completion and infrastructure fields. The workflow consumes only explicitly configured repository secrets and leaves the existing no-key smoke workflow as a plumbing test.

- Add a real Provider preflight before SWE-bench Docker execution, using the same isolated model configuration and a bounded minimal request. Record the preflight source in the harness fingerprint so endpoint, authentication, protocol and model-ID failures stop before expensive task execution.

- Treat Git submodule entries as opaque gitlink fingerprints during workspace evidence capture. Preserve fail-closed behavior for non-Git nested repositories while allowing large repositories with untouched submodules to reach independent grading.

- Record the five-task Direct SWE-bench baseline and targeted Astropy post-fix rerun. Retain the pre-fix 6/12 resolved, 6/12 false-completion, 3/15 infrastructure result under its original code identity; the repaired Astropy task resolved 3/3.

- Publish the final repaired Direct baseline: 15/15 officially assessed, 9/15 resolved, 6/15 false completions and 0 infrastructure failures on the five-task cohort. Keep it as the reference arm for later Planned/reviewer comparisons.

- Record a fresh 45-run DeepSeek V4.1 Flash ablation on the current revision. Direct, planned and evaluator-only planned-no-review each passed 15/15 on the five-task miniature suite with no false completions or infrastructure failures; planning and review added measurable latency and token overhead without a quality lift in this sample. Publish the protocol, code/harness fingerprints and sanitized aggregate while keeping cost unknown when catalog pricing is unavailable.

- Clarify Windows-hosted evaluation through WSL2/Linux Docker, separate distribution/image storage, and budget-aware Codespaces pilot limits; require checking firmware virtualization and actual Docker API access.

- Add a source-only SWE-bench Lite controller with a fixed 20-task cohort, reproducible dataset export, pinned official harness, separate agent/grading containers, validation before model calls and immutable resume identities. Keep official resolution, Forge completion, test integrity and infrastructure failures separate. Document the evaluation-machine setup; current evidence covers protocol/fixture checks, not Docker integration or SWE-bench model scores.

- Qualify the final conversation changes with the full Windows check, isolated Edge smoke, clean tgz installation and a seeded real-model reference task. Retain the initial integration timeout failures and document calibrated lifecycle waits. Publish all 45 clean coding runs across five miniature tasks, three workflows and three repetitions, with no demonstrated quality gain from extra planning/review on this sample.

- Keep Web history navigation and new conversations available during background execution. Scope drafts, in-page attachments and pending model/effort/mode/workflow choices to each chat, reject late frames from old SSE subscriptions, and stage mode changes for the next message without changing active-run permissions. Preserve exclusive canonical-project execution ownership.
- Add on-demand same-project conversation search/read over Pi's selected branches, with UUID and canonical-project validation, bounded output/scans, source revisions and untrusted historical provenance. Exclude trash, private subdirectories, thinking, tool output and hidden host messages; admit only the host-owned readers in Plan/Ask.

- Retry transient OS sharing errors when reading service records, preserve malformed-record failures, and publish service state through the existing atomic replacement helper. Terminate Windows verification process trees without blocking the host event loop.
- Give native Pi bash/powershell calls a 120-second default only when no timeout is supplied. Pi retains execution/cancellation ownership; long commands can supply an explicit timeout and failures return to the model.
- Run independent Git metadata reads concurrently to reduce Windows phase and checkpoint overhead; retain existing bounds and evidence semantics.
- Fix planned tasks that remained unfinished after the model called `run_verification` without configured checks: canonicalize the skipped outcome and remove the misleading empty failure report. Add a Pi tool-call → host check → task-index regression.
- Bundle public `web_search` and `web_fetch` as Pi extension tools for Web and CLI, with source URLs, bounded output, cancellation, address/redirect checks and an opt-out plus actual document-connection diagnostic under Settings → Tools. Read-only modes admit only the host-owned web readers.

- Combine bounded inspection and planning in one handoff, with a separate planning fallback for older replies. Focus independent review on one complete requirement ledger and full hunks; pass previous blocking findings to fresh repair reviewers. Missing verification no longer hides failed review, budget or finalization states.
- Add counterbalanced small-task evaluation with explicit frozen budgets and execution-only timing, plus paired correct/defective candidate reviewer diagnostics with independently validated oracles, false positives, missed defects and abstentions. Preserve earlier synthetic and natural-task evidence separately.

- Add an evaluator-only reviewer fault-injection challenge. A known hidden defect is inserted after implementation in an isolated fixture; planned review must detect and repair it while planned-no-review exposes the held-out false completion. Record the real DeepSeek diagnostic separately from the clean-task ablation.

- Show files written or edited by a task in a delivery card, including non-Git projects, with one-click opening in the right-side file viewer. Treat a project with no configured verification commands as completed implementation with an explicit unverified state; hide continuation controls and keep read-only Plan skips quiet.

- Recover Web model length/empty stops through two bounded Pi settlement continuations without changing model effort or resetting parent usage. Do not advance incomplete output to verification; repair legacy continuation records that hid a truncated implementation behind a missing-checks error. Add actual-file Pi integration regressions.

- Resume planned tasks at a validated saved phase with their goal, acceptance, plan, original protection baseline and consumed repair count; revalidate before review and preserve same-session context without duplicating user messages. Reconsider ordinary defaults once during inspection, retain blocking ambiguities, and expose stop reasons beside a compact, collapsible task summary. Add explicit standard/long-task budget form presets.

- Add strict `protect` configuration for literal files and directories. Capture content before model execution, preserve initial dirty content across repairs, and reject changed or unconfirmed protection even when checks pass. CLI, Web and persisted verification share this gate.
- Supply independent reviewers complete staged/unstaged/untracked text patches, bounded to 2,000 lines per file and 60,000 characters overall. Incomplete, sensitive, binary or oversized evidence requires attention instead of silent truncation.
- Retry malformed review JSON once inside the same reviewer Pi session and parent budget; preserve format-retry evidence and stop after the second invalid result.
- Add evaluator-only `planned-no-review` / three-arm `ablation` execution and a reproducible baseline/reference validator with isolated workspaces and retained failure logs. Production HTTP requests cannot disable review.
- Make continuation a real same-session operation: stopped, interrupted and budget-limited tasks use a hidden host continuation message, preserve the current workspace context, retry malformed inspect/plan handoffs once, and no longer expose a duplicated original user prompt. Increase new-install execution defaults to 90 minutes, 240 model turns, 500 tool calls, 300,000 generated tokens and 40 USD; existing settings remain unchanged.

- Preserve an interrupted task's adaptive/planned workflow from the composer as well as the task center, including after restart; cover resume without unwanted planning, review or extra model calls.
- Gate planned delivery on a fresh, read-only Pi reviewer with a dedicated JSON result contract and aggregate parent-budget accounting, without sharing the implementation transcript or falling back to self-review.
- Separate generated-output limits from cumulative request/cache tokens: the prior default was 200,000 generated tokens with the optional cumulative guard disabled; new installations now use the documented 300,000-token long-task baseline while retaining existing saved limits.
- Add pinned cohort validation for repository evaluations: baseline/reference failures are retained as infrastructure skips, invalid tasks do not send model requests, and the validation artifact is bound to the suite fingerprint; add a regression for this gate.
- Persist a host-owned task requirement ledger separately from model intent, so goals, constraints, acceptance IDs, affected paths and unresolved questions survive phase transitions, legacy restore and compaction handoffs.
- Make repository evaluation reports durable on fatal startup, budget or cleanup errors, extend bounded Windows worktree cleanup, and publish the first real-model Axios pilot with false-completion and infrastructure-failure classification.
- Add structured subagent handoffs for file scope, deliverables, acceptance and dependencies, with explicit completed/unverified/parent-action result guidance and immutable scope on read-only follow-ups.
- Exclude Pi shell wall-clock duration from repeated-evidence fingerprints, preserving command output, exit status, other structured evidence and custom-tool duration fields; cover varying bash/PowerShell timings and the real Pi shell loop.
- Resolve all planned user prompts through read-only structured understanding instead of regex shortcuts, and keep adaptive hints out of completion gates; preserve complete constraints and acceptance ahead of background context.
- Route explicit host verification actions without natural-language inference, and derive read-only completion labels from the executed permission mode.
- Accept one schema-valid final JSON handoff after evidence prose while rejecting ambiguous objects and trailing instructions; retain the real-provider failure and separately fingerprinted corrected repository runs.
- Share host finalization across adaptive and planned executions, hold success pending until sealing/restoration/persistence, and fail consistently on injected cleanup/storage faults without erasing historical checks.
- Coalesce usage/progress persistence, skip superseded queued index writes, record write volume, and detect repeated successful shell evidence as well as reads and failures.
- Add versioned planning handoffs with host-assigned acceptance IDs, exact review coverage, and a stop before implementation for invalid plans; retain legacy task compatibility and adaptive short paths.
- Add a read-only execution graph projection over Pi history with stable task/phase/message/tool identities, retry edges, actual check results and interruption semantics, exposed in the right-side execution view.
- Represent each fresh-context delivery reviewer as an explicit timeline model node under its own attempt, distinguish it in the UI, and preserve previous reviews across retries and history recovery.
- Require documentation changes alongside behavior changes, with a bilingual contribution workflow and preserved evaluation protocol fingerprints.
- Bind verification to bounded workspace observations and command configuration, and invalidate stale evidence across sessions after undo, proposal application, terminal operations and observed external edits.
- Separate execution, automated verification and model review in completion reporting; add bounded review repairs and explicit inspection/planning handoffs.
- Add asynchronous child-agent start/wait/result collection with a settlement guard, and selected proposal application followed by configured verification under the same project ownership.
- Run queued tasks across up to three projects with per-project FIFO order, independent cancellation, committed snapshots and ownership-race deferral.
- Add repeated-evidence progress warnings and bounded needs-attention stops, durable goal context through Pi compaction, and explainable task-relevant scoped memory recall.
- Fix extension requests being routed to verification-only work and isolate external declaration acceptance from unrelated ambient types discovered during real-model repository evaluation.
- Separate input/output/cache usage and unknown pricing, harden Windows metadata replacement, and expand repository evaluation fixtures and runtime fingerprints.
- Document architecture decisions, failure semantics, source/test evidence and remaining runtime, permission and evaluation gaps in Architecture Deep Dive.

## 0.2.0

- Added task-owned working-file checkpoints, diff review and selective conflict-checked undo that preserves pre-existing dirty work and Git index contents.
- Added a detached local Web service, durable FIFO jobs, frozen job settings and explicit recovery for interrupted executions.
- Added writable Pi subagents in isolated Git worktrees, reviewable proposals, selective application and workspace cleanup.
- Added an optional provider coding-compatibility probe for streaming text, tool-call arguments and tool-result continuation.
- Added reviewed project/session memory candidates with provenance, deduplication, replacement conflicts and revision checks.
- Added pinned repository evaluation with independent external oracles, protected files, workflow comparisons and false-completion reporting.
- Added tarball validation, clean-install release checks, and tag-driven GitHub Release automation.
- Hardened session startup/shutdown, provider deletion and rebinding, project-lock cleanup, fork ownership and stale UI controls.

Pi 1.4.0 continues to own model/tool loops, sessions, authentication, compaction, MCP, Skills and resource discovery. Fixture checks do not establish real-model coding quality.
