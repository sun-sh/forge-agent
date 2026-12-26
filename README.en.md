# Forge Agent

**Code locally, with inspectable changes, verification and interruption recovery.**

[Simplified Chinese](README.md) · English

[![CI](https://github.com/sun-sh/forge-agent/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/sun-sh/forge-agent/actions/workflows/ci.yml)
[![MIT License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Forge is a local Web-first coding agent built on **Pi Coding Agent 1.4.0**.

Architecturally, it follows a **single-loop runtime + host control plane** pattern: Pi owns the model/tool loop, while Forge owns host reliability—defaulting to **fast-path deterministic guardrails** (edit-time syntax diagnostics, order-invariant post-edit test evidence gate, 5-dimension budgets, stall detection) plus TOCTOU-resistant protected paths, checkpoints, and an optional Docker sandbox, keeping staged planning and worktree subagents explicitly opt-in.

![Forge Web workspace](docs/assets/workspace.png)

*Edge acceptance screenshot using an isolated local fixture service; demonstrates the UI rather than model coding scores. [30-second screenshot walkthrough](docs/assets/walkthrough.gif).*

## Capabilities at a Glance

| Area | Owner | Details & Key Modules |
| --- | --- | --- |
| **Dual workspace** | Forge + Pi | Local Web workspace (Git diff, file browser, bounded terminal, task center) plus Pi TUI client |
| **Coding tools, edit diagnostics & optional Docker sandbox** | Pi + Forge | Pi built-in read/write/edit/search/shell tools; Forge adds zero-side-effect edit-time syntax diagnostics (`src/verification/edit-diagnostics.ts`, JSON/YAML/JS/Python AST), bounded command execution (`src/tools/command.ts`), and an optional Docker container sandbox (`src/tools/sandbox.ts`: `--network none`, `--cap-drop=ALL`, `--read-only`, zero host secret pass-through) |
| **Task state machine & recovery** | Forge | `src/task/controller.ts`, checkpoints, output-limit continuation, and restart recovery without replaying side effects |
| **MCP protocol ecosystem** | Forge + Pi | `src/web/mcp.ts`: stdio + Streamable HTTP, OAuth PKCE, `Codemode / Deferred / Direct / Hidden` exposure modes, and idle reconnection |
| **Skills & slash commands** | Forge + Pi | 11 built-in slash commands plus project skill/template discovery, local directory import, preview, toggle, and hot reload (`src/web/skills.ts`) |
| **Lifecycle extensions & zero-config test gate** | Forge + Pi | Wired via Pi `ExtensionFactory`: strict `forge-agent.json` verification, shell timeouts, zero-config affected test discovery & log summarization (`src/verification/test-discovery.ts`, `src/verification/auto-verify.ts`), and an on-demand post-edit test evidence gate for default `direct` tasks (`src/task/direct-evidence.ts`, no always-on discipline prompt) |
| **Security boundaries & TOCTOU-resistant protection** | Forge | `src/verification/protected.ts` ancestor `lstat` + `realpath` + `ino/mtime/size` checks, project trust, read-only Plan/Ask modes, token + HttpOnly cookie gateway auth, and DNS IP pinning against SSRF (`src/web/network.ts`) |
| **Compaction, read-paging guard & 5-dimension budgets** | Pi + Forge | Automatic/manual/cancellable compaction; `src/task/inspect-guard.ts` bounds whole-file read paging during inspect; duration, turn, tool-call, output-token, and USD cost limits (`src/task/budget.ts`) |
| **3-tier cross-session memory** | Forge | `src/web/memory.ts`: `global / project / session` layers, 4 item kinds, provenance tracking, review queue, plus on-demand same-project session references (`src/web/conversations.ts`) |
| **Async subagents & Git worktree isolation** | Forge | `src/web/subagents.ts` and `src/task/worktrees.ts`: read-only exploration/review and worktree-isolated patch proposals verified in the main repo after approval |
| **SWE-bench ablation & regrading pipeline** | Forge | External Docker oracle grading, keyless regrading, and reproducible comparison workflows (`.github/workflows/swebench-*.yml`); historical ablations and current-version runs are tied to their exact commits (see [Evaluation evidence](#evaluation-evidence)) |

## Start locally

Prepare Git, Node.js **>= 22.19.0**, and an available model service:

```bash
git clone https://github.com/sun-sh/forge-agent.git
cd forge-agent
npm ci
npm run build
npm start
```

Startup opens the default browser. The default local address is `http://127.0.0.1:4317/`.

1. Open **Settings → Services → Add service** (`设置 → 服务 → 添加服务`). Enter the protocol, Base URL and key, fetch and select models or enter an ID, test and save. Keyless local services can be explicitly configured.
2. Choose a model, reasoning effort and **Agent / Plan / Ask** under the composer. Agent defaults to adaptive execution; only the secondary “Plan and execute” choice enables staged orchestration.
3. Open a project or send the first message to create a managed project folder. The paperclip, drag-and-drop and pasted images supply attachments.

The editor supports OpenAI Chat Completions, Responses and Anthropic Messages interfaces. The current Web UI is Chinese. See the [user guide](docs/usage.en.md) for setup and protocol boundaries. Pi supplies the optional terminal client; run `npm link` from source to use `forge-agent`.

## Documentation

| Goal | Start here |
| --- | --- |
| Install, configure and use Forge | [English guide](docs/usage.en.md) · [中文指南](docs/usage.md) |
| Understand architecture and security | [Architecture map (English)](docs/architecture.md) · [Architecture Deep Dive (Chinese)](docs/architecture-deep-dive.md) · [Security (English)](SECURITY.md) · [Local security guide (Chinese)](docs/usage.md#本机数据与安全) |
| Configure verification and recovery | [Task results (bilingual)](docs/task-results.md#english) · [Operations (bilingual)](docs/operations.md#english) |
| Read evaluation findings and the full catalog | [Evaluation overview](docs/evaluation.md#english-overview) · [All docs and historical reports](docs/README.md) |

## Architecture & Design Trade-offs

Forge focuses on the **host control plane** above Pi rather than reimplementing a model loop or imposing a heavy multi-agent DAG on every task:

```mermaid
flowchart TD
  UI["Web Workspace / Pi TUI"] --> GW["Local Gateway & Session Control<br/>Auth · Project Lease · Durable FIFO Queue"]
  GW --> Host["Forge Host Control Plane"]
  Host <--> Pi["Pi Coding Agent 1.4.0<br/>Single Loop · Tools · Compaction · MCP / Skills"]
  Host --> Guard["Fast-Path Deterministic Guardrails (Default)<br/>Edit Diagnostics · DirectEvidenceGate · 5D Budget · Stall Guard"]
  Host --> Safety["Safety & Evidence Boundaries<br/>TOCTOU Protection · Workspace Freshness · Optional Docker · Checkpoints"]
  Host --> Opt["Opt-In Extensions (Non-Default)<br/>Planned State Machine + Reviewer · Read-Only Subagents · Worktrees · 3-Tier Memory"]
```

### Three Key Architecture Decisions

1. **Single-loop default, staged orchestration opt-in**: Coding has strong objective oracles (AST parsers, tests, typecheckers, Git diffs), so a capable model in a shared-context single loop is the fastest default path; `Planned` orchestration, independent review, and Git worktree proposals remain opt-in.
2. **Fast-path deterministic guardrails instead of always-on LLM supervision**: No always-on discipline prompt and no default independent reviewer; normal runs proceed with minimal friction, and deterministic host checks or a 1-shot follow-up intervene only on syntax errors, missing tests, unresolved test failures, post-pass shell edits, stalls, or budget limits.
3. **Execution completion separated from acceptance, bound to current workspace state**: Model prose never attests acceptance; checks and test receipts bind to workspace fingerprints so external or shell edits invalidate stale passes, and protected paths verify against pre-execution baselines with TOCTOU-resistant checks.

### Source Layout

| Path | Responsibility |
| --- | --- |
| `src/pi-cli.ts` | CLI entry; wires Pi TUI, identity, and verification extension |
| `src/web/server.ts`, `src/web/routes-*.ts` | Local Web gateway, auth, session lifecycle, MCP/skills/settings/workspace routes, and SSE streaming |
| `src/web/session-extensions.ts` | Pi lifecycle hooks for edit-time diagnostics, `DirectEvidenceGate`, budgets, and stall guards |
| `src/web/memory.ts`, `src/web/subagents.ts` | 3-tier cross-session memory (`global/project/session` + review queue) and read-only/worktree subagents |
| `src/web/ui/` | Browser client: chat, history, Git diff, file browser, bounded terminal, and task center |
| `src/task/` | Task controller (`controller.ts`), post-edit test gate (`direct-evidence.ts`), read-paging guard (`inspect-guard.ts`), 5D budgets (`budget.ts`), queue, checkpoints, and worktrees (`worktrees.ts`) |
| `src/verification/` | Edit syntax diagnostics (`edit-diagnostics.ts`), affected test discovery & summarization (`test-discovery.ts`, `auto-verify.ts`), TOCTOU-resistant protection (`protected.ts`), and workspace stamps (`evidence.ts`) |
| `src/tools/command.ts`, `src/tools/sandbox.ts` | Bounded command executor and optional Docker container sandbox shared by verification and local terminal actions |
| Pi Coding Agent SDK | Model/tool turns, providers, sessions, compaction, MCP, Skills, and resource discovery |

## Operational conventions

- **Delivery vs. acceptance**: implementation finishes as **implemented · unverified** (`result.status=implemented_unverified`). Configured checks and independent model review remain separate evidence, and stale checks revert to pending. See [task results](docs/task-results.md).
- **Opt-in planning & review**: Adaptive execution stays the default. Staged planning and independent review are opt-in experimental workflows (standard reviewer limits: 5 min / 24 turns / 120 tool calls / 32K output tokens / $4; see [review outcomes](docs/review-outcomes.md)).
- **Bounded parallelism & web tools**: up to 3 different projects queue in parallel; ordinary workers have no shell, MCP, or nested delegation (see [subagent design](docs/subagents.md)). Public web search and URL reading work out of the box without a search API key and can be toggled under **Settings → Tools**.

## Configure verification and protected paths

Create `forge-agent.json` in the target project root; YAML is also supported:

```json
{
  "verify": [
    { "name": "typecheck", "command": "npm run typecheck", "timeoutMs": 120000 },
    { "name": "test", "command": "npm test", "timeoutMs": 300000 }
  ],
  "verifyRetries": 2,
  "protect": ["tests", "package-lock.json"]
}
```

Only `verify`, `verifyRetries`, `protect`, and optional `sandbox` are accepted (unknown fields fail). Commands require project trust, and failure output returns verbatim to the model. `protect` accepts literal project-relative paths; pre-existing dirty edits form the baseline, and changes or incomplete observations block delivery. `sandbox` applies to Forge-executed verification and bounded terminal commands (not built-in Pi shell tools). See the [schema](forge-agent.schema.json) and [user guide](docs/usage.en.md).

## Long tasks and local data

New installations allow 90 minutes, 240 turns, 500 tool calls, 300,000 generated tokens, and a $40 cost ceiling per segment (**Settings → About → Execution budget** offers a four-hour preset). Reaching a limit saves state and explains why; continuing opens a new segment while preserving requirements, baselines, and repair counts.

Data defaults to `~/.forge-agent` (`FORGE_AGENT_HOME` and legacy `PFORGE_HOME` / `~/.pforge` supported). Tools, MCP, extensions, and commands run with the launching user's OS permissions; trust and worktrees are not OS sandboxes. See [SECURITY.md](SECURITY.md) (and the Chinese summary in [docs/security.zh.md](docs/security.zh.md)).

## Evaluation evidence (engineering checks, current-version live A/B, and historical baselines)

To avoid conflating older commits or mock unit tests with current live-model repair accuracy, evidence is strictly separated into three tiers:

### 1. Current-version (`v0.3.2`) deterministic engineering checks (no LLM)
- `npm run check` (4-matrix CI: Ubuntu/Windows × Node 22/24): **68 test files / Ubuntu 1,026 · Windows 1,029 tests** covering edit-time syntax diagnostics, order-invariant `DirectEvidenceGate` and post-pass shell-edit staleness detection, TAP/Node 24 test output parsing, zero-config affected test discovery (including Django `runtests.py` and `unittest_*.py`), optional Docker sandbox, TOCTOU-resistant protected paths, task recovery, fault injection, and clean tarball packaging.
- `web-ui-smoke`: dedicated headless browser workflow (enforcing `pipefail` and `result.json.passed === true`) verifying Web workspace startup, auth, sessions, and rendering.

### 2. Controlled live comparison (`a3a66a6` / `063fe73`): Forge Direct vs Forge without Direct extensions
On **3 validated fresh unseen repositories** (`mwaskom__seaborn-3010`, `pylint-dev__pylint-7080`, `django__django-17087`; `gpt-6.2-sol` / `openai-responses` / `medium` / `repeat=2`, 0 infrastructure failures), we compared **Forge Direct** against **Forge without Direct extensions** (historical arm id `bare-pi`, running inside the same Forge Web host, protected-path checks, and budgets with Direct extensions disabled; see the [full comparison report](docs/evaluations/direct-vs-bare-pi-2026-12-24.md)):

| Arm | Commit | Officially resolved | False completion | `PASS_TO_PASS` regressions | Infra failures | Total tokens | P50 latency |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Forge Direct (before prompt/tool cleanup) | `063fe73` | 4 / 6 | 2 | 0 | 0 | 3.16M | 158.0 s |
| **Forge Direct (no always-on discipline prompt)** | **`a3a66a6`** | **4 / 6** | **2** | **0** | **0** | **1.98M (−37.3%)** | **123.6 s (−21.8%)** |
| Forge without Direct extensions (historical id `bare-pi`) | `063fe73` | 4 / 6 | 2 | 0 | 0 | 1.51M | 95.6 s |

**Takeaway**: Trace inspection exposed 3 engineering bugs (fixed in `063fe73`) plus an always-on `git log` prompt and default `run_affected_tests` tool. Removing that always-on bloat (`a3a66a6`) cut Forge Direct request tokens by **−37.3%** and P50 latency by **−21.8%** with 0 false nudges and 0 regressions (`v0.3.2` subsequently hardened `DirectEvidenceGate` order invariance, shell-edit staleness, TAP/Node 24 parsing, and `web-ui-smoke` CI without re-running paid LLM evals). Resolution stayed tied (**4/6** each), and `a3a66a6` still used +31.1% more request tokens than the disabled-extension arm (95.7% of the delta was cache reads; provider pricing unknown). Forge's proven value is **host execution governance and fail-closed guardrails**, not an inflated base-model repair claim.

### 3. Historical live-model baselines (bound to their recorded commits)

**Unseen-repository before/after ablation (`eacb62f` vs `1b32733`, 2026-12-23 / 2026-12-24)** (`gpt-6.2-sol` / `medium`, 3 unseen repos × 2 repeats = 18 runs per revision; see [comparison](docs/evaluations/swebench-ablation-2026-12-24.md), [baseline](docs/evaluations/swebench-ablation-2026-12-23.md), and [18-run failure attribution](docs/evaluations/failure-attribution-2026-12-24.md)):
- `InspectReadGuard` cut `planned` total tokens from 9.84M to **3.77M (−61.6%)** (`xarray-4094` peak **−86.5%**), while 17/18 non-empty patches localized the right file with 0 `PASS_TO_PASS` regressions; `planned` remained fragile at the `behavior_plan` handoff gate (1/6 resolved, 0/6 completed), reinforcing Adaptive/Direct as default.

**Earlier five-issue three-arm ablation (`e17f903` / `ee74e75`, 2026-11-12)** (`deepseek-flash`, 5 issues × 3 runs per arm = 45 executions; see the [full report](docs/evaluations/swebench-ablation-2026-11-12.md)):

| Metric | Direct (default) | Planned (no review) | Planned + independent reviewer |
| --- | ---: | ---: | ---: |
| Officially resolved | **9/15** (60.0%) | **11/15** (73.3%) | **9/15** (60.0%) |
| Correct completed delivery | **9/15** | **11/15** | **5/15** |
| False completion | 6 | 4 | 4 |
| Request tokens (incl. cache reads) | 9.23M (1.00×) | 18.96M (2.05×) | 25.29M (2.74×) |

**Engineering takeaway**: while the reviewer arm lowered false completions, it blocked four patches that passed official grading and consumed **2.74×** Direct request tokens without improving resolution. Adaptive execution remains the default and planning/review stay opt-in experimental workflows.

See the [evaluation overview](docs/evaluation.md#english-overview) and [documentation catalog](docs/README.md) for protocols, failure diagnoses, and historical archives.

```bash
npm run check
npm run test:web
npm run pack:check
npm run eval:smoke -- --workflow ablation
```

[GitHub v0.3.2](https://github.com/sun-sh/forge-agent/releases/tag/v0.3.2) provides an installable tarball and SHA-256. Download and verify it, run `npm install -g ./forge-agent-0.3.2.tgz`, then `forge-agent web`. npm registry publication and desktop installers are not released; see [operations](docs/operations.md). Sanitized reproduction cases and [contributions](CONTRIBUTING.md) are welcome.

[MIT License](LICENSE). Thanks to [Pi](https://github.com/earendil-works/pi) and the project's open-source dependencies.
