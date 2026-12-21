# Forge Agent

**在本机完成编码任务，让修改、验证和中断恢复都有可核对的记录。**

简体中文 · [English](README.en.md)

[![CI](https://github.com/sun-sh/forge-agent/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/sun-sh/forge-agent/actions/workflows/ci.yml)
[![MIT License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Forge 是一个以 Web 工作区为主的本机 coding agent。连接你配置的模型，打开项目后即可对话、编辑文件、运行工具和检查 Git 差异。

Forge 基于 **Pi Coding Agent 1.4.0** 构建，Pi 负责模型与工具循环。项目重点不是另写一套 Agent Runtime，而是做好本机编码任务的宿主层：任务状态与恢复、基于当前证据的验证和保护门禁，以及围绕这些流程的 Web 工作区。

![Forge Web 工作区](docs/assets/workspace.png)

*本地模拟服务下的 Edge 验收截图，展示界面而非模型编码成绩。[30 秒截图导览](docs/assets/walkthrough.gif)。*

## 核心工程亮点

- **Pi 上层的宿主控制层**：复用 Pi 1.4.0 负责模型与工具循环，Forge 聚焦任务状态机、检查点与中断恢复、执行预算，以及独立 worktree 中的子 Agent 补丁提案。
- **防 TOCTOU 的验证与保护门禁**（`src/verification/protected.ts`）：逐层 `lstat` 校验祖先路径防 symlink 穿越、`realpath` 边界检查，并在读取前后比对 `ino / mtimeMs / ctimeMs / size` 与字节指纹，防止受保护文件在执行期间被篡改或误放行。
- **以受控消融决定默认策略**：基于 SWE-bench Lite 5 题 × 3 轮对照实验（见下方[评测证据](#评测证据)），验证了默认开启独立模型审阅会增加开销并误拦通过补丁，因此默认保留自适应执行。

## 核心能力一览

| 能力域 | 归属 | 说明与关键模块 |
| --- | --- | --- |
| **双端工作台** | Forge + Pi | 本机 Web 工作区（Git Diff、文件浏览、可控终端、任务中心）+ Pi TUI 终端入口 |
| **编程工具与有界命令执行** | Pi + Forge | Pi 内置读/写/改/搜索/Shell 工具；Forge 实现 `src/tools/command.ts` 有界超时与进程树终止（早期自研原型保留在 tag `archive-prototype-v0.1`） |
| **任务状态机与中断恢复** | Forge | `src/task/controller.ts`、检查点、输出截断续接与重启恢复，不重复追加请求也不重放工具副作用 |
| **MCP 协议生态** | Forge + Pi | `src/web/mcp.ts`：stdio + Streamable HTTP、OAuth PKCE、`Codemode / Deferred / Direct / Hidden` 四种暴露策略与空闲重连 |
| **Skill 技能包与 Slash Command** | Forge + Pi | 内置 11 个斜杠命令 + 项目技能/模板发现、本地目录导入、预览、开关与热重载（`src/web/skills.ts`） |
| **生命周期扩展与验证门禁** | Forge + Pi | 基于 Pi `ExtensionFactory` 挂接验证、Shell 超时与行为门禁扩展；`forge-agent.json` 严格 Schema |
| **安全边界与防 TOCTOU 保护路径** | Forge | `src/verification/protected.ts` 逐层 `lstat` + `realpath` + `ino/mtime/size` 校验、项目信任、Plan/Ask 只读模式、本地网关 Token + HttpOnly Cookie、公网 IP 固定防 SSRF（`src/web/network.ts`） |
| **上下文压缩与五维预算** | Pi + Forge | 自动/手动/可取消压缩；时长、回合、工具调用、生成 Token 与费用五维预算限额（`src/task/budget.ts`） |
| **三层跨会话记忆** | Forge | `src/web/memory.ts`：`global / project / session` 三层记忆、四类标签、来源证据 `provenance` 与待审阅队列；`src/web/conversations.ts` 支持同项目旧会话按需引用 |
| **异步子 Agent 与 Git Worktree 隔离** | Forge | `src/web/subagents.ts` 与 `src/task/worktrees.ts`：只读探索/审阅 + 独立 worktree 补丁提案，人工审阅应用后主项目复验 |
| **SWE-bench 消融评测流水线** | Forge | 保留 45 次三组对照实测、外部 Oracle 与无 Key 补判工作流（`.github/workflows/swebench-*.yml`） |

## 快速启动

准备 Git、Node.js **>= 22.19.0** 和一个可用的模型服务：

```bash
git clone https://github.com/sun-sh/forge-agent.git
cd forge-agent
npm ci
npm run build
npm start
```

启动后自动打开默认浏览器，本机默认地址为 `http://127.0.0.1:4317/`。

1. **设置 → 服务 → 添加服务**：填写协议、Base URL 和 Key，获取并批量选择模型，或手填模型 ID；测试后保存。本机免 Key 服务也可显式配置。
2. 在聊天框下方选择模型、推理强度和 **Agent / Plan / Ask**。Agent 默认自适应执行；只有明确选择二级菜单中的“规划并执行”才启用阶段控制。
3. 选择已有项目，或直接发送首条消息，Forge 会在自己的项目目录中创建独立文件夹。回形针、拖放和粘贴可提供图片、代码或文本附件。

兼容 OpenAI Chat Completions、Responses 和 Anthropic Messages 接口。当前 Web 界面为中文；完整设置与协议边界见[使用指南](docs/usage.md)。终端入口由 Pi 提供，可在源码目录运行 `npm link` 后使用 `forge-agent`。

## 文档与入口

| 你要做什么 | 从这里开始 |
| --- | --- |
| 安装、配置与日常使用 | [中文指南](docs/usage.md) · [English guide](docs/usage.en.md) |
| 中文阅读项目结构 | [架构深读（中文）](docs/architecture-deep-dive.md) |
| 中文阅读安全与验证 | [结果语义（中文）](docs/task-results.md#中文) · [中文安全说明](docs/security.zh.md) |
| English technical references | [Architecture map](docs/architecture.md) · [SECURITY.md](SECURITY.md) |
| 配置验证、运行与恢复 | [结果语义](docs/task-results.md) · [运行手册](docs/operations.md) |
| 查看评测结论和完整目录 | [评测中文摘要](docs/evaluation.md#中文摘要) · [全部文档与历史报告](docs/README.md) |

## 项目重点与代码结构

Forge 的 Agent 工程工作集中在 Pi 上方的宿主控制层，而不是模型推理或工具循环本身：

```mermaid
flowchart TD
  User[用户] --> Web[Forge Web 工作区]
  Web --> Gateway[Forge 本机网关]
  Gateway --> Host[Forge 宿主控制<br/>任务状态 · 权限 · 预算 · 恢复]
  Host <--> Pi[Pi AgentSession<br/>模型与工具循环 · 会话]
  Pi --> Model[已配置的模型服务]
  Pi --> Tools[Pi 工具 · MCP · Skills]
  Host --> Evidence[Forge 证据门禁<br/>验证 · 保护路径]
  Evidence <--> Project[本机项目文件]
  Host --> State[任务记录 · 检查点]
  Host --> Result[进度 · 结果 · 产物]
  Result --> Web
  CLI[可选 CLI] --> TUI[Pi TUI]
  TUI --> Pi
```

一次 Web 请求由 Forge 建立宿主任务并交给 Pi 执行模型/工具回合；Forge 再根据当前工作区、验证输出和保护路径证据管理状态与恢复。CLI 则直接使用 Pi 的 TUI，并接入 Forge 的验证扩展。下方代码表对应图中的主要模块。

| 目录 / 文件 | 职责 |
| --- | --- |
| `src/pi-cli.ts` | CLI 入口；接入 Pi TUI、身份与验证扩展 |
| `src/web/server.ts`、`src/web/` | 本机 Web 网关、API、项目/会话/Provider 适配和执行生命周期 |
| `src/web/ui/` | 浏览器客户端：聊天、历史会话、设置、工作区与任务进度 |
| `src/task/` | 宿主任务状态、阶段编排、队列、预算、持久化、检查点和子任务 |
| `src/verification/` | 项目检查、受保护路径和当前版本证据门禁 |
| `src/tools/command.ts` | 验证和本机终端共用的有界命令执行器 |
| Pi Coding Agent SDK | 模型/工具回合、Provider、会话、压缩、MCP、Skills 与资源发现 |

中文读者可从[架构深读](docs/architecture-deep-dive.md)了解组件关系、任务流程和设计取舍；上方代码表给出源码定位。简明组件总览另有[英文版](docs/architecture.md)。

## 核心行为

| 需要 | Forge 的处理 |
| --- | --- |
| **检查可交付性** | 配置验证绑定工作区和规则指纹；保护文件变化即使测试通过也会失败。历史通过与当前通过分开展示。 |
| **可选的规划闭环** | 调研同时产出简短计划，缺失时才补独立规划；实现后验证并独立审阅，附有界历史命令回执，修复后聚焦复查；约束与验收完整保留，模型推断不增加用户要求。 |
| **中断后继续** | 保留 Pi 会话与当前文件，从有效的已保存阶段继续；不重复追加原始请求，不自动重放工具调用。验证/审阅阶段恢复先重新验证。 |
| **交付文件可见** | 任务卡列出 Forge 观察到的文件工具写入/修改，可点击打开；shell 创建的文件目前不保证进入交付清单，可在右侧“文件”面板浏览。 |
| **紧凑的可视化** | 项目组织会话与分支，用户消息靠右，过程默认折叠；右侧查看差异、文件、终端与执行历史，聊天框旁展示暂停原因。 |
| **会话独立、按需引用** | 后台任务运行时可切换其他会话或新建对话；模型、推理强度和模式选择按会话暂存，下一条消息生效。明确要求引用同项目旧对话时，可检索并分段读取来源；不自动合并历史。 |
| **受控的并行工作** | 最多 3 个不同项目排队并行；子 Agent 可只读探索/审阅，worker 在独立 worktree 提出补丁，主项目由用户审阅应用并验证。 |

规划与独立审阅是显式选择的实验流程，默认保持自适应。Reviewer 标准上限为 5 分钟、24 回合、120 次工具、32,000 生成 token 和 $4 预算（扩展档需显式开启）；预算耗尽、证据不足和具体缺陷会分别记录，审阅结论不等于外部验收。详见[审阅结果](docs/review-outcomes.md#中文)与[子 Agent 设计](docs/subagents.md)。

网页搜索与网址正文读取默认可用，无需搜索 API Key，可在 **设置 → 工具** 中开关并测试连接；需要交互或登录的动态网页通过浏览器 MCP 接入。模型管理、MCP、Skills、上下文压缩与分层记忆均可在界面中管理。普通 worker 不授予 shell、MCP 或嵌套委派权限，适合有界文件任务。

## 配置验证与保护路径

在目标项目根目录创建 `forge-agent.json`（也支持 YAML）：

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

只接受 `verify`、`verifyRetries`、`protect`，未知字段报错。命令需要项目信任，失败输出原样返回模型且不会以成功退出。`protect` 接受字面项目相对路径，执行前的用户脏改动作为保护基线，任何变化或无法完整观察都会阻止交付。详情见 [Schema](forge-agent.schema.json) 与[使用说明](docs/usage.md)。

实现结束统一标记为“已实现 · 需求未验收”（`result.status=implemented_unverified`）。“配置检查通过”与“独立模型审阅通过”各自只代表对应证据，过期检查会重新显示待检查。未配置验证命令时显示“未配置自动验证”，模型主动调用 `run_verification` 与宿主检查共享同一状态。单条回复触及最大输出（含仅思考无正文/工具调用）时，Web 宿主最多续接两次并受同一任务预算约束。详情见[结果语义](docs/task-results.md)。

## 长任务与本机数据

新安装单段默认 90 分钟、240 模型回合、500 工具调用、300,000 生成 token，累计请求 token 默认只统计，费用上限 $40。**设置 → 关于 → 执行预算** 提供四小时长任务预设，保留原费用上限，保存后在下一次执行或继续时生效；已有配置不被覆盖。

达到上限会保存状态并说明原因；点击继续开启新的有界用量段，目标、保护基线和已用修复次数保留。后台运行见[运行与恢复](docs/operations.md)。

数据默认在 `~/.forge-agent`，支持 `FORGE_AGENT_HOME` 及旧 `PFORGE_HOME` / `~/.pforge`。新项目集中管理，主动打开的外部文件夹在原位置工作。远程模型仍会收到相关内容；Agent、MCP、扩展和命令拥有启动者系统权限，信任与 worktree 都不是 OS 沙箱。中文边界见[使用指南本机安全章节](docs/usage.md#本机数据与安全)；更完整的策略为英文版 [SECURITY.md](SECURITY.md)。

中文安全入口：[安全边界说明](docs/security.zh.md)。英文版 SECURITY.md 提供完整威胁模型和控制清单。

## 评测证据

**SWE-bench Lite 三组工作流消融**（2026-11-12，5 道 issue × 每组 3 轮 = 45 次执行，详见[完整报告](docs/evaluations/swebench-ablation-2026-11-12.md)）：

| 指标 | Direct（默认） | Planned（无审阅） | Planned + 独立 Reviewer |
| --- | ---: | ---: | ---: |
| 官方通过 | **9/15** (60.0%) | **11/15** (73.3%) | **9/15** (60.0%) |
| 正确且完成交付 | **9/15** | **11/15** | **5/15** |
| 误完成（完成但未通过） | 6 | 4 | 4 |
| 请求 Token（含缓存读取） | 9.23M (1.00×) | 18.96M (2.05×) | 25.29M (2.74×) |

**工程结论**：带独立 Reviewer 的组别虽然降低了误完成数，但同时阻断了 4 份官方通过的补丁，且请求 Token 达到 Direct 的 **2.74 倍**，没有带来交付率提升。在 5 道独立题目的小样本下，我们据此保持 **Adaptive 自适应执行为默认**，将规划与独立审阅保留为显式可选的实验流程。

更多协议细节、失败案例与历史快照见[评测摘要](docs/evaluation.md#中文摘要)和[文档目录](docs/README.md)。[真实模型 GitHub 工作流](.github/workflows/swebench-real.yml)需要配置 Provider Secrets；[无 Key 补判](.github/workflows/swebench-regrade.yml)可对保留补丁重新判分。

```bash
npm run check
npm run test:web
npm run pack:check
npm run eval:smoke -- --workflow ablation
```

[GitHub v0.2.1](https://github.com/sun-sh/forge-agent/releases/tag/v0.2.1) 提供可安装的 tgz 与 SHA-256；下载并核对后，可用 `npm install -g ./forge-agent-0.2.1.tgz` 安装，再运行 `forge-agent web`。尚未发布 npm registry 或桌面安装器；发布流程见[运行文档](docs/operations.md)。欢迎提供脱敏复现或参与[贡献](CONTRIBUTING.md)。

[MIT License](LICENSE)。感谢 [Pi](https://github.com/earendil-works/pi) 和本项目使用的开源依赖。
