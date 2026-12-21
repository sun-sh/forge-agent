# Forge Agent

**Code locally, with inspectable changes, verification and interruption recovery.**

[Simplified Chinese](README.md) · English

[![CI](https://github.com/sun-sh/forge-agent/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/sun-sh/forge-agent/actions/workflows/ci.yml)
[![MIT License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Forge is a local coding agent with a Web workspace. Connect a model you configure, open a project, and chat, edit files, run tools and inspect Git changes.

Forge is built on **Pi Coding Agent 1.4.0**, which owns model and tool turns. Forge's focus is the host layer around a local coding task: durable task state and recovery, evidence-based verification/protection, and a Web workspace for inspecting the work. It does not implement a second model/tool loop.

![Forge Web workspace](docs/assets/workspace.png)

*Edge acceptance screenshot using an isolated local fixture service; demonstrates the UI rather than model coding scores. [30-second screenshot walkthrough](docs/assets/walkthrough.gif).*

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
| **SWE-bench ablation pipeline** | Forge | 45-run three-arm comparison (keeping Adaptive as the default; see [Evaluation evidence](#evaluation-evidence)), external oracle grading, and keyless regrading workflows (`.github/workflows/swebench-*.yml`) |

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

Only `verify`, `verifyRetries`, and `protect` are accepted (unknown fields fail). Commands require project trust, and failure output returns verbatim to the model. `protect` accepts literal project-relative paths; pre-existing dirty edits form the baseline, and changes or incomplete observations block delivery. See the [schema](forge-agent.schema.json) and [user guide](docs/usage.en.md).

## Long tasks and local data

New installations allow 90 minutes, 240 turns, 500 tool calls, 300,000 generated tokens, and a $40 cost ceiling per segment (**Settings → About → Execution budget** offers a four-hour preset). Reaching a limit saves state and explains why; continuing opens a new segment while preserving requirements, baselines, and repair counts.

Data defaults to `~/.forge-agent` (`FORGE_AGENT_HOME` and legacy `PFORGE_HOME` / `~/.pforge` supported). Tools, MCP, extensions, and commands run with the launching user's OS permissions; trust and worktrees are not OS sandboxes. See [SECURITY.md](SECURITY.md) (and the Chinese summary in [docs/security.zh.md](docs/security.zh.md)).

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
