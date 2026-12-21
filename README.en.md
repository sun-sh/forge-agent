# Forge Agent

**Code locally, with inspectable changes, verification and interruption recovery.**

[Simplified Chinese](README.md) · English

[![CI](https://github.com/sun-sh/forge-agent/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/sun-sh/forge-agent/actions/workflows/ci.yml)
[![MIT License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Forge is a local coding agent with a Web workspace. Connect a model you configure, open a project, and chat, edit files, run tools and inspect Git changes.

Forge is built on **Pi Coding Agent 1.4.0**, which owns model and tool turns. Forge's focus is the host layer around a local coding task: durable task state and recovery, evidence-based verification/protection, and a Web workspace for inspecting the work. It does not implement a second model/tool loop.

![Forge Web workspace](docs/assets/workspace.png)

*Edge acceptance screenshot using an isolated local fixture service; demonstrates the UI rather than model coding scores. [30-second screenshot walkthrough](docs/assets/walkthrough.gif).*

## Key Engineering Highlights

- **Host control layer above Pi 1.4.0**: Pi owns the model/tool loop while Forge implements durable task state, checkpoints, interruption recovery, execution budgets, and worktree-isolated subagent patch proposals.
- **TOCTOU-resistant protected-path & verification gate** (`src/verification/protected.ts`): validates every ancestor with `lstat` against symlink traversal, enforces `realpath` containment, and compares `ino / mtimeMs / ctimeMs / size` plus byte digests before and after reads so modified or unobservable protected paths block delivery.
- **Evidence-driven defaults via SWE-bench Lite ablation**: a controlled 5-issue × 3-run workflow comparison (see [Evaluation evidence](#evaluation-evidence)) showed default independent review adds token overhead and blocks passing patches, keeping Adaptive execution as the default.

## Capabilities at a Glance

| Area | Owner | Details & Key Modules |
| --- | --- | --- |
| **Dual workspace** | Forge + Pi | Local Web workspace (Git diff, file browser, bounded terminal, task center) plus Pi TUI client |
| **Coding tools & bounded execution** | Pi + Forge | Pi built-in read/write/edit/search/shell tools; Forge adds `src/tools/command.ts` timeouts and process-tree termination (legacy self-built runtime preserved at tag `archive-prototype-v0.1`) |
| **Task state machine & recovery** | Forge | `src/task/controller.ts`, checkpoints, output-limit continuation, and restart recovery without replaying side effects |
| **MCP protocol ecosystem** | Forge + Pi | `src/web/mcp.ts`: stdio + Streamable HTTP, OAuth PKCE, `Codemode / Deferred / Direct / Hidden` exposure modes, and idle reconnection |
| **Skills & slash commands** | Forge + Pi | 11 built-in slash commands plus project skill/template discovery, local directory import, preview, toggle, and hot reload (`src/web/skills.ts`) |
| **Lifecycle extensions & verification gate** | Forge + Pi | Verification, shell timeout, and behavior gates wired via Pi `ExtensionFactory`; strict `forge-agent.json` schema |
| **Security boundaries & TOCTOU-resistant protection** | Forge | `src/verification/protected.ts` ancestor `lstat` + `realpath` + `ino/mtime/size` checks, project trust, read-only Plan/Ask modes, token + HttpOnly cookie gateway auth, and DNS IP pinning against SSRF (`src/web/network.ts`) |
| **Compaction & 5-dimension budgets** | Pi + Forge | Automatic/manual/cancellable compaction plus duration, turn, tool-call, output-token, and USD cost limits (`src/task/budget.ts`) |
| **3-tier cross-session memory** | Forge | `src/web/memory.ts`: `global / project / session` layers, 4 item kinds, provenance tracking, review queue, plus on-demand same-project session references (`src/web/conversations.ts`) |
| **Async subagents & Git worktree isolation** | Forge | `src/web/subagents.ts` and `src/task/worktrees.ts`: read-only exploration/review and worktree-isolated patch proposals verified in the main repo after approval |
| **SWE-bench ablation pipeline** | Forge | Retained 45-run three-arm workflow comparison, external oracle grading, and keyless regrading workflows (`.github/workflows/swebench-*.yml`) |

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

## Project focus and source layout

The Agent engineering work lives in the host controls above Pi, not in model inference or a custom runtime:

```mermaid
flowchart TD
  User[User] --> Web[Forge Web workspace]
  Web --> Gateway[Forge local gateway]
  Gateway --> Host[Forge host controls<br/>task state · permissions · budgets · recovery]
  Host <--> Pi[Pi AgentSession<br/>model/tool loop · sessions]
  Pi --> Model[Configured model provider]
  Pi --> Tools[Pi tools · MCP · Skills]
  Host --> Evidence[Forge evidence gates<br/>verification · protected paths]
  Evidence <--> Project[Local project files]
  Host --> State[Task records · checkpoints]
  Host --> Result[Progress · result · artifacts]
  Result --> Web
  CLI[Optional CLI] --> TUI[Pi TUI]
  TUI --> Pi
```

A Web request enters the Forge host layer, which creates and tracks the task while Pi executes model/tool turns. Forge uses workspace, verification and protected-path evidence to manage task state and recovery. The optional CLI uses Pi's TUI with Forge's verification extension. The source map below locates the main components.

| Path | Responsibility |
| --- | --- |
| `src/pi-cli.ts` | CLI entry; wires Pi TUI, identity and verification extension |
| `src/web/server.ts`, `src/web/` | Local Web gateway/API, project/session/provider adapters and execution lifecycle |
| `src/web/ui/` | Browser client: chat, history, settings, workspace and task progress |
| `src/task/` | Host task state, orchestration, queue, budgets, persistence, checkpoints and child tasks |
| `src/verification/` | Configured checks, protected paths and current-workspace evidence gates |
| `src/tools/command.ts` | Bounded command executor shared by verification and local terminal actions |
| Pi Coding Agent SDK | Model/tool turns, providers, sessions, compaction, MCP, Skills and resource discovery |

See [architecture overview](docs/architecture.md) for component relationships and the Chinese [Architecture Deep Dive](docs/architecture-deep-dive.md) for state, permission and recovery tradeoffs.

## Core behavior

| Need | Forge behavior |
| --- | --- |
| **Check delivery** | Verification binds to workspace and configuration fingerprints. Changed protected files fail delivery even when tests pass. Historical passes remain distinct from current evidence. |
| **Opt into planning** | Inspection returns a concise plan in the same handoff; a separate planning call is a fallback. Implementation, verification and independent review preserve requirements; bounded historical command receipts inform review, and repair reviews focus on prior findings. Model interpretations do not add user authority. |
| **Continue interrupted work** | Reuse the Pi conversation and files at a valid saved phase, without appending the original request or replaying tools. Interrupted verify/review begins with fresh verification. |
| **Make delivery files visible** | The task lists file-tool writes/edits observed by Forge and opens them in the viewer. Shell-created files are not guaranteed to appear in that list; browse them in the right-side Files panel. |
| **Keep the UI focused** | Project-based conversations and forks, right-aligned user messages and folded process output. Changes, files, terminal and execution records live on the right; pause reasons appear beside the composer. |
| **Keep conversations independent** | Switch chats or start a new one while a task runs in the background. Model, effort and mode choices stay with each chat and take effect on its next message. On request, search and read bounded references from other conversations in the same project, without automatically merging history. |
| **Bound parallel work** | Queue up to three different projects. Subagents explore/review with readers; workers propose changes in isolated worktrees for user-reviewed application and main-project verification. |

Planned execution and independent review are explicit experimental options; adaptive remains the default. Standard reviewer limits are 5 minutes, 24 turns, 120 tool calls, 32,000 output tokens, and a $4 ceiling (extended limits are opt-in). Budget exhaustion, missing evidence, and concrete findings are tracked separately, and model review does not replace external acceptance. See [review outcomes](docs/review-outcomes.md) and [subagent design](docs/subagents.md).

Public web search and URL text reading work out of the box without a search API key, with an opt-out and connection test under **Settings → Tools**; interactive or authenticated pages use browser MCP. Models, MCP, Skills, compaction, and scoped reference memory are managed in the UI. Ordinary workers have no shell, MCP, or nested delegation and fit bounded file tasks.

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

Only `verify`, `verifyRetries`, and `protect` are accepted; unknown fields fail. Commands require project trust, and exact failure output returns to the model without producing a successful exit. `protect` accepts literal project-relative paths; pre-existing dirty edits form the baseline, and changes or incomplete observations block delivery. See the [schema](forge-agent.schema.json) and [user guide](docs/usage.en.md).

Implementation finishes as **implemented · unverified** (`result.status=implemented_unverified`). Configured checks and model review represent separate evidence, and stale checks revert to pending inspection. Unconfigured projects report **checks not configured** consistently across both host and model-initiated `run_verification` calls. Output-limit stops (including reasoning-only responses) trigger at most two continuations under the same task budget. See [task results](docs/task-results.md) for lifecycle and API semantics.

## Long tasks and local data

New installations allow 90 minutes, 240 model turns, 500 tool calls and 300,000 generated tokens per segment, with cumulative request tokens measured by default and a $40 cost ceiling. **Settings → About → Execution budget** provides a four-hour preset that preserves the cost ceiling. Saving affects the next execution or continuation; existing saved limits remain unchanged.

Reaching a limit preserves state and explains why execution stopped. Continue starts a new bounded usage segment while retaining requirements, the protection baseline and consumed repair count. See [operations and recovery](docs/operations.md) for detached execution.

Data defaults to `~/.forge-agent`, with `FORGE_AGENT_HOME` and legacy `PFORGE_HOME` / `~/.pforge` support. Managed projects are centralized; external folders stay in place. Remote models still receive relevant content. Tools, MCP, extensions and commands have the launching user's OS permissions; trust and worktrees are not OS sandboxes. See [SECURITY.md](SECURITY.md).

## Evaluation evidence

**SWE-bench Lite three-arm workflow ablation** (2026-11-12, 5 issues × 3 runs per arm = 45 executions; see the [full report](docs/evaluations/swebench-ablation-2026-11-12.md)):

| Metric | Direct (default) | Planned (no review) | Planned + independent reviewer |
| --- | ---: | ---: | ---: |
| Officially resolved | **9/15** (60.0%) | **11/15** (73.3%) | **9/15** (60.0%) |
| Correct completed delivery | **9/15** | **11/15** | **5/15** |
| False completion | 6 | 4 | 4 |
| Request tokens (incl. cache reads) | 9.23M (1.00×) | 18.96M (2.05×) | 25.29M (2.74×) |

**Engineering takeaway**: while the reviewer arm lowered false completions, it blocked four patches that passed official grading and consumed **2.74×** Direct request tokens without improving resolution. Because the sample spans five independent issues, Adaptive execution remains the default and planning/review stay opt-in experimental workflows.

See the [evaluation overview](docs/evaluation.md#english-overview) and [documentation catalog](docs/README.md) for protocols, failure diagnoses, and historical archives.

```bash
npm run check
npm run test:web
npm run pack:check
npm run eval:smoke -- --workflow ablation
```

[GitHub v0.2.1](https://github.com/sun-sh/forge-agent/releases/tag/v0.2.1) provides an installable tarball and SHA-256. Download and verify it, run `npm install -g ./forge-agent-0.2.1.tgz`, then `forge-agent web`. npm registry publication and desktop installers are not released; see [operations](docs/operations.md). Sanitized reproduction cases and [contributions](CONTRIBUTING.md) are welcome.

[MIT License](LICENSE). Thanks to [Pi](https://github.com/earendil-works/pi) and the project's open-source dependencies.
