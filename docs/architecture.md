# Forge Agent architecture and current scope

The current package is `forge-agent` 0.3.3 and pins Pi Coding Agent and Pi AI to 1.12.0.

See [Architecture Deep Dive](architecture-deep-dive.md) for design decisions,
failure semantics, source/test references and the remaining gaps.

forge-agent is a **host control plane** built on the Pi Coding Agent SDK. It does not fork Pi
or implement a second agent loop. It uses Pi's coding-agent session, tools, history, settings,
compaction, and resource discovery, and layers fast-path deterministic guardrails (edit-time
syntax diagnostics, order-invariant post-edit test evidence gating, read-paging guards, 5D
budgets, stall detection), safety boundaries (TOCTOU-resistant protected paths, optional Docker
container sandbox, workspace freshness fingerprints, checkpoints), and opt-in staged
orchestration / worktree subagents on top.

```mermaid
flowchart TD
  Browser["forge-agent Web client"] --> Gateway["forge-agent local Web gateway"]
  Gateway --> Session["Pi createAgentSession"]
  CLI["forge-agent CLI"] --> Main["Pi main"]
  Main --> Session
  Session --> Pi["Pi agent loop, tools, sessions, models and resources"]
  Verify["forge-agent verification extension"] --> Session
  Modes["forge-agent Web mode policy"] --> Session
  Session --> Delegation["Forge parent-owned subagent catalog and budgets"]
  Delegation --> Children["Independent Pi sessions: readers and worktree writers"]
  Gateway --> Queue["Durable FIFO and detached service"]
  Gateway --> Checkpoints["Working-file checkpoints and reviewed proposals"]
  Gateway --> Memory["Scoped memory and reviewed candidates"]
```

## Ownership

The Web client's managed subagents use independent Pi sessions with a
parent-owned catalog, restricted tools, shared budgets and cancellation. Writers
use detached worktrees and produce proposals requiring explicit user application.
See [subagent design and current boundaries](subagents.md). Planned delivery uses
a host-owned reviewer gate in a fresh read-only Pi child context, supplied with
the goal, preserved requirements, observed changes and verification evidence.
It receives no implementation transcript and remains model evidence rather than
proof of correctness.

| Capability | Implementation |
| --- | --- |
| Agent reasoning/tool loop and automatic continuation | Pi `AgentSession`, created through `createAgentSession`; CLI delegates to Pi `main`. |
| Model calls, provider authentication, model catalog | Pi `ModelRuntime` and `pi-ai`; forge-agent adds the Web editor for compatible third-party providers. |
| Persistent conversation and compaction | Pi `SessionManager` and session APIs; forge-agent groups and renders history in the browser. |
| Settings and project trust | Pi `SettingsManager`, `ProjectTrustStore`, and resource loading APIs. |
| Tools, skills, context files, extensions, prompt templates | Pi's tools and `DefaultResourceLoader`, with the Web limitations below. |
| Web interface and streaming transport | forge-agent `src/web/` and `src/web/ui/`. |
| Workspace inspection and user attachments | forge-agent `src/web/files.ts`, the right-side workspace, and the shared bounded command executor: trusted project-file search/preview, bounded image/file attachments, and an explicit user-controlled terminal. |
| Agent / Plan / Ask | forge-agent policy registered as a Pi extension; Plan and Ask allow built-in file readers and the host-owned public web readers. |
| Project verification, edit diagnostics, affected-test discovery & Docker sandbox | `src/config.ts`, `src/verification/pi-extension.ts`, `src/verification/verify.ts`, `src/verification/edit-diagnostics.ts`, `src/verification/test-discovery.ts`, `src/verification/auto-verify.ts`, `src/tools/command.ts`, and `src/tools/sandbox.ts`. |
| Direct fast-path evidence gate & read-paging guard | `src/task/direct-evidence.ts`, `src/task/review-evidence.ts`, `src/task/inspect-guard.ts`, and `src/web/session-extensions.ts`: tracks unresolved failing test commands regardless of run order, invalidates stale passes on post-pass shell edits, parses TAP and Node 22/24 reporter counts, and bounds whole-file inspect paging. |
| Local gateway authorization | forge-agent `src/web/auth.ts` and gateway checks; separate from Pi's provider credentials. |
| Web MCP management | forge-agent `src/web/mcp.ts`, `src/web/mcp-runtime.ts` and `src/web/ui/mcp.js`: scoped editing, probes, browser authorization, per-tool controls and session connection views. Pi owns validation, protocol, OAuth and execution. |
| Planned task orchestration | `src/task/controller.ts` and `plan.ts`: schema-validated task understanding, preserved constraints/acceptance, bounded repairs; Pi still executes every model/tool turn. |
| Host completion and execution records | `src/task/lifecycle.ts` unifies finalization failure/success; `timeline.ts` projects a stable read-only graph from Pi history with explicit missing-result and timing semantics. |
| Home ownership and task index | `src/task/registry.ts`: one Web owner per home, stale-owner recovery, write diagnostics, superseded-write coalescing and write-volume counters; high-frequency usage is coalesced while critical task boundaries persist. |
| Project execution ownership | forge-agent `src/web/executions.ts` and `src/project-identity.ts`; Agent prompts, terminal commands, project-trust changes, and shutdown share one canonical-directory reservation. |
| Execution budgets | forge-agent `src/task/budget.ts` and Web hooks; each execution observes duration, model turns, tool calls, provider-reported tokens and cost, then aborts Pi and records `budget_exceeded`. |
| Git change evidence and bounded diff preview | forge-agent `src/task/git.ts` and the Web changes panel; pre-existing dirty files are marked. |
| Checkpoints and worktree proposals | `src/task/checkpoints.ts` and `worktrees.ts`: bounded content snapshots, HEAD/index fingerprints, conflict-checked selected-file undo/application and interrupted-write journals. |
| Background execution | `src/task/queue.ts` persists FIFO jobs and frozen settings before admission; `src/web/service.ts` manages a detached gateway using authenticated live-instance control. |
| Reviewed memory | `src/web/memory.ts` stores pending model candidates separately from injected memory; acceptance requires current revisions and checks duplicates, source ownership and replacement conflicts. |

The CLI's TUI remains Pi's interface. The Web interface is forge-agent's own
implementation. Using the Pi SDK does not automatically expose every Pi CLI
feature in the browser.

Both entry points add a shared `forge_identity` prompt section and explicit Web
or terminal interface context through Pi's `before_agent_start` extension hook.
Greetings and capability introductions focus on Forge Agent and the current
interface; architecture questions retain accurate attribution to the Pi runtime.
A narrow `context_with_system` projection replaces only the pinned SDK's exact
default identity preamble, including when replaying older sessions. It preserves
custom system prompts, tool declarations, rules, project context, skills and mode
policies, and leaves the stored transcript unchanged. Repository descriptions and
earlier assistant introductions do not determine the current product interface.

### Direct test evidence

The Web adapter uses `collectWebDirectEvidence` for Pi's one-shot evidence follow-up and final settlement. It pairs tool calls with results on the selected branch and tracks source and test edits separately. Before the first built-in edit, a complete Git comparison with unchanged HEAD records a changed path or `null` in `details.forgeDirectChange` at failure time. Without a usable Git baseline, Direct tries to capture a workspace digest before the first shell command. An unchanged digest supports a baseline reproduction. Otherwise `forgeDirectUnattributed` preserves the failure without guessing a changed file.

`src/task/direct-test-command.ts` preserves command identity, including filters. `src/task/node-test-report.ts` evaluates TAP and spec totals and, when unambiguous, compares individual case names in memory. A matching command cannot clear a known failed case by skipping it. The native tool error and exit status take priority. Condensed or truncated output cannot establish a pass.

`src/verification/test-discovery.ts` groups candidates by source. A test edit is its own target. A source can have a paired filename or, without a pair, a relative static value import discovered by `src/verification/test-imports.ts`. The lexer reads bounded file contents without executing project code. Directory and cross-package name suggestions alone cannot confirm a target. Each explicitly linked source needs one matching passing file.

When the existing verification plan covers all missing targets, the extension can defer to the trusted verification hook. Only complete, current single-file Node checks without filters or skips can supplement Agent passes. The host checks the report, protection and workspace digest again at settlement. It keeps configured and tool matches separate and never clears an Agent failure with a configured check.

`refreshProjectEvidence` can invalidate full or partial passes even without configured verification. Attributed failures block delivery. A gap can finish with `needs_test_evidence` and allow an explicit, model-backed recheck. Adjacent continuations retain unresolved failures but must gather fresh passes. See [result semantics](task-results.md#english) and the [target comparison](evaluations/direct-targets-2026-12-28.md#english-summary).

## Product-owned task controller

Adaptive Agent execution is the default path. The Web composer also exposes
**规划并执行** behind a collapsed second-level control for explicit staged execution.
The selected workflow is persisted with the current Pi session; new conversations
always start adaptive and ignore legacy global workflow preferences. Web prompts
send the selected workflow explicitly; API prompts that omit it use `direct`, even
when the session previously selected `planned`. The product-owned controller coordinates:

`Inspect → Plan → Implement → Verify → Review → Complete`

Each phase is a Pi prompt or custom continuation, so tool calls and automatic
model recovery still belong to Pi. The controller owns phase transitions, a
shared bounded verification/review repair budget, cancellation, durable task entries in the
Pi branch, and the completion gate. A task cannot become complete from model
prose alone: configured verification must pass and the review response must be
structured and issue-free. Each concrete blocking review repair returns to implementation,
verification, and review, without resetting retries. Inspection and planning have host
handoff contracts in system context, separate from the visible user message.
The derived `task/result.ts` projection exposes `implemented_unverified` separately from legacy completed execution. Generic checks and model review cannot attest to complete behavioral acceptance; task lists, snapshots and SSE recompute the projection. This avoids a second persisted source of truth and preserves queue/recovery behavior. [Result semantics](task-results.md) specify API and evaluation compatibility.

The Web status says “configured checks passed” rather than implying issue resolution. It reports independent model review separately and marks implementation acceptance as unverified in both workflows. Delivery cards derive their labels from current verification evidence; a saved `validation=verified` field cannot override stale evidence or protection problems. This is an evidence-presentation correction, not additional behavioral validation.

Missing or stale evidence for configured checks produces `needs_attention`. With no checks configured, implementation may complete as explicitly unverified/unreviewed; a model-triggered empty check cannot leave a false empty report behind.

`src/verification/evidence.ts` records bounded workspace content fingerprints and
command-configuration hashes separately from display-only Git diffs. Reports keep
their historical `passed`/`failed` result; `evidence.freshness` distinguishes current,
stale, and unconfirmed observations. Only a nonempty, consistently successful report
with current evidence can satisfy the verification gate. Review metadata binds the
model verdict to the verification evidence ID. Host undo, proposal application and
terminal commands invalidate evidence for all project sessions and durable task records,
even on partial failure. Session/task reads and history restoration observe external
changes with a short idle-query cache. Staleness is sticky until an explicit new check.
Limits, excluded paths and the non-atomic observation boundary are documented in the
[usage guide](usage.en.md). Source contents and credential values are never persisted
in workspace fingerprints.

The controller stores a versioned snapshot after phase changes, verification
evidence, and review. On process restart a running snapshot becomes
`interrupted`. Selecting **继续** in the Web client triggers a fresh inspection
of the current workspace. Restarting the service alone does not replay the
previous prompt or its side effects.

The budget runtime is attached to the host execution rather than to one phase.
It therefore covers planned inspection, implementation, verification repairs,
review, automatic Pi recovery, and explicit continuation within that execution.
The same runtime also guards adaptive prompts. Adaptive change and verification
runs, including answer/exploration prompts, receive a durable execution envelope: request,
workflow, model, budget, Git baseline and observed changes are written to the
Pi branch and task index. The envelope does not turn adaptive execution into a
multi-stage plan; it makes the short path inspectable and recoverable. Provider
usage is observed when Pi emits a completed assistant message, so the limits
are protective host guards rather than exact billing cutoffs. Changing the
configured limits affects the next execution; it does not rewrite an existing
snapshot. Usage separates input, output, cache reads and cache writes. In-flight
responses arriving after a stop are still counted, and missing prices remain unknown.

Public web search/read are bundled Pi extension tools in Web and CLI; settings expose the opt-out and an actual document-read diagnostic. Mozilla Readability/jsdom extract text with scripts and remote resources disabled. Bounded HTTP requests validate and pin public addresses on each redirect. Interactive/authenticated pages still use browser MCP. See [network usage](usage.en.md#network-and-basic-tools). Native Pi shells receive a 120-second default only when the model omits a timeout; Pi retains execution and cancellation.

## Web integration limits

- Pi's CLI loads its built-in MCP, codemode, and tool-search extensions. The Web
  adapter now installs the same factories and preserves Pi's builtin,
  replaceable, disabled-extension, and project-trust semantics. The Web mode
  policy still blocks dynamically activated or nested MCP calls in Plan and Ask.
- Web settings expose MCP CRUD, global/project overlays, per-tool exposure, connection tests,
  browser OAuth and per-session status with reconnection.
  The control plane uses Pi's public extension registration API for validation and
  temporary Pi sessions for probes and authorization. A small adapter captures the built-in
  extension's public command/tool registrations, reads its RPC status, and preserves original
  tool names. It reloads idle sessions after configuration
  changes. See [MCP management](mcp-management.md) for lifecycle and credential rules.
- Skills and compatible extensions use Pi discovery. Terminal-specific custom
  extension UI cannot be rendered as an arbitrary browser component; the Web
  adapter reports that limitation.
- API-key setup is available in Web settings. Provider OAuth is still completed
  through Pi's TUI flow. The browser then uses the saved credential through Pi.
- Pi has additional history capabilities; the Web client exposes grouped history,
  search, reopening, renaming, pinning, archive/trash/restore, compaction, and
  message-level forks. Web history metadata is stored as Pi custom entries, while
  names use Pi session-info entries. A fork uses a disposable Pi session manager
  and `createBranchedSession()` so the live source session is never moved. Saved
  sessions can be exported as Markdown or structured JSON without changing the
  source branch. `/queue` persists subsequent text tasks after Pi has saved the
  first turn; a detached gateway can survive the launching terminal. The queue
  executes through the same prompt path and never implements model/tool turns.
- Verification reports are persisted as an atomic project latest record and a
  run-specific evidence file, and the corresponding outcome is also appended to
  the Pi session branch. The Web task panel displays the associated evidence.

- The right-side workspace has independent Git changes, project-file, and terminal
  views. Project files are checked again at reference time for path containment,
  symlinks, sensitive names, size, and text content. Images are validated by MIME,
  file header, and aggregate size before Pi receives them. The terminal is a
  separate explicit-user API, requires project trust, uses the shared bounded
  command executor. The terminal, Agent, trust changes, and service shutdown
  use the same project reservation, so aliases such as junctions cannot bypass
  the exclusion. Closing the service aborts an active terminal through the same
  signal and waits for the reservation to release.

For planned tasks forge-agent captures a Git baseline and later compares the current
status. The Web panel shows staged, unstaged, and untracked files, previews
bounded text diffs, refuses symlink escapes and sensitive credential files, and
marks files already dirty before the task. It reports Git, unborn-repository,
and non-Git limits instead of attributing every workspace change to the agent.

Current lifecycle limits matter: a Forge home is intentionally single-owner, so
a second gateway sharing it is rejected. Up to three queued jobs run across
different projects, with FIFO order per canonical project/session. Busy projects
do not block others; per-job cancellation drains only its own execution tree.
Queue snapshots expose committed disk state; restart
marks running jobs interrupted and preserves queued jobs. Explicit retry creates
a new execution that checks current state. The service is a detached local process,
not an OS startup service or distributed scheduler. Scoped memory remains reference
injection, with model proposals accepted only after user review. Global
and project memory are stored under the Forge home, and project memory uses the
canonical real directory with validated legacy migration; Pi owns automatic
compaction.
Memory injection also reserves separate prompt budgets for global, project and
session layers. The active session and project scopes therefore remain visible
when a user has accumulated a large global memory; the Web settings surface
shows the selected and truncated budget for the current session. This remains
reviewed reference material, ranked using the current goal's English/Chinese
lexical terms while prioritizing constraints and preferences. Settings expose
selected IDs/reasons. A bounded host checkpoint rebuilt from durable task state
preserves the goal, phase, handoff and unresolved findings in Pi's prompt through
compaction. Repeated unchanged tool evidence produces a strategy warning and
then a bounded needs-attention stop, including successful shell calls. Fingerprints
exclude only wall-clock duration from results matching Pi's built-in shell contract;
output, exit status and other structured evidence remain significant. Raw results
are unchanged. See [task scheduling](task-scheduling.md).
Pending
candidates carry evidence and session ownership, do not enter the prompt, and
are not inherited as controllable records by a normal fork. The same ownership
rule applies to child tasks and checkpoints.
The [product review](product-audit.md) records reproduced cases and acceptance criteria.

## Active and legacy code

The product entry points are `src/pi-cli.ts` and `src/web/server.ts`. Their
dependencies are emitted by TypeScript and Web assets are copied by
`scripts/build.mjs`. `vitest.config.ts` discovers `tests/**/*.test.{ts,js}`;
TypeScript checks `tests/**/*.test.ts`. Legacy tests stay outside this tree.

Earlier self-built agent, provider, context, MCP, security, storage, and eval
modules, tests and old demos are preserved under git tag `archive-prototype-v0.1`
rather than kept in the active branch. They are
excluded from the active product and must not be counted as implemented features
or passing active tests. The active task evaluation harness is
`scripts/evaluate-agent.mjs`; the larger pinned-repository harness is
`scripts/evaluate-repository.mjs`. Both use the supported Web/Pi path.

## Release assessment

The current version is suitable for local development and early feedback. A
browser that opens and a passing mock-provider test suite do not establish
frontier coding performance or external provider compatibility.

The task controller, Git review, durable evidence/drafts and Pi MCP integration
have regression and browser coverage. The small scripted evaluation suite checks
the plumbing, not frontier coding quality. Real-model results on larger coding
tasks and broader provider compatibility remain necessary before generalizing.
See [evaluation](evaluation.md) and [the product audit](product-audit.md).

## Change recovery and distribution

Each trusted Agent execution in a Git root attempts a bounded working-file
checkpoint. Missing Git or unsupported files produce explicit limits without
inventing rollback coverage. Undo restores the exact captured dirty baseline,
leaves HEAD/index alone and rejects later edits, changed index/HEAD or stale
revisions. Worker proposals compare the main project with their seeded baseline;
application takes the same project lease and creates its own undo checkpoint.
Writes are journaled per file, so an interrupted multi-file write requires review
and is never automatically replayed. Snapshots have per-run bounds but no global
retention quota. These controls are not process isolation or a backup system.

The package checker validates tarball assets, private-file exclusions and the
unpacked CLI. CI tests Windows/Ubuntu and Node 22/24. A separate release workflow
checks clean tarball installs on both platforms and creates a GitHub Release only
for a tag matching the package version. See [operations and upgrades](operations.md)
for storage schemas, migration, cleanup and downgrade limits.

## Conversation boundaries

Pi owns each conversation branch. `web/conversations.ts` adds on-demand, read-only references over top-level Pi history files with canonical project checks, UUID lookup, bounded scans/reads and revision-aware pagination. It never merges histories or promotes text into memory/verification. Private child directories and trash are excluded; current live managers provide up-to-date saved messages without changing their branch.

The Web client distinguishes navigation locks from execution locks. SSE subscriptions belong to the selected session; aborting a subscription does not cancel server execution. Late frames are rejected by both subscription abort state and session ID. Draft attachments and next-message model/effort/mode/workflow choices are cached per conversation; selecting a future mode never calls the running session's permission endpoint. Configuration is applied while idle before admitting the next user prompt. Canonical project execution ownership remains exclusive.


Independent review additionally derives bounded native shell receipts in `src/task/review-evidence.ts` from the selected Pi journal and latest implementation phase. They are historical observations, not fresh verification or additional user requirements. Truncation/omission and source limits stay explicit; thinking, conversation prose and MCP/custom tool outputs are excluded. The reviewer receives no new execution permissions. This evidence-handoff fix has regression coverage and must not inherit quality scores from earlier runtime fingerprints.
