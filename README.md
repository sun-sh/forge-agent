# Forge Agent

**在本机完成编码任务，让修改、验证和中断恢复都有可核对的记录。**

简体中文 · [English](README.en.md)

[![CI](https://github.com/sun-sh/forge-agent/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/sun-sh/forge-agent/actions/workflows/ci.yml)
[![MIT License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Forge 是一个以 Web 工作区为主的本机 coding agent，基于 **Pi Coding Agent 1.4.0** 构建。

架构上采用 **「单主循环 + 宿主侧确定性控制面（Host Control Plane）」**：Pi 负责模型与工具主循环，Forge 专注把本机编码任务管可靠——默认路径靠无常驻纪律提示的**确定性快通道护栏**（写时语法诊断、顺序无关的 post-edit 测试门禁、五维预算、停滞检测）和**防 TOCTOU 保护/检查点/可选 Docker 沙箱**兜底，复杂阶段编排与 Worktree 子 Agent 保持显式按需开启。

![Forge Web 工作区](docs/assets/workspace.png)

*本地模拟服务下的 Edge 验收截图，展示界面而非模型编码成绩。[30 秒截图导览](docs/assets/walkthrough.gif)。*

## 核心能力一览

| 能力域 | 归属 | 说明与关键模块 |
| --- | --- | --- |
| **双端工作台** | Forge + Pi | 本机 Web 工作区（Git Diff、文件浏览、可控终端、任务中心）+ Pi TUI 终端入口 |
| **编程工具、写时诊断与可选容器沙箱** | Pi + Forge | Pi 内置读/写/改/搜索/Shell 工具；Forge 提供 `src/verification/edit-diagnostics.ts` 零副作用写时语法诊断（JSON/YAML/JS/Python AST）、`src/tools/command.ts` 有界命令执行与 `src/tools/sandbox.ts` 可选 Docker 容器沙箱（`--network none` / `--cap-drop=ALL` / `--read-only` / 零宿主机密钥透传） |
| **任务状态机与中断恢复** | Forge | `src/task/controller.ts`、检查点、输出截断续接与重启恢复，不重复追加请求也不重放工具副作用 |
| **MCP 协议生态** | Forge + Pi | `src/web/mcp.ts`：stdio + Streamable HTTP、OAuth PKCE、`Codemode / Deferred / Direct / Hidden` 四种暴露策略与空闲重连 |
| **Skill 技能包与 Slash Command** | Forge + Pi | 内置 11 个斜杠命令 + 项目技能/模板发现、本地目录导入、预览、开关与热重载（`src/web/skills.ts`） |
| **生命周期扩展与零配置测试门禁** | Forge + Pi | 基于 Pi `ExtensionFactory` 挂接 `forge-agent.json` 严格验证、Shell 超时、零配置受影响测试探测与日志摘要（`src/verification/test-discovery.ts`、`src/verification/auto-verify.ts`），以及默认不注入常驻纪律提示、按需追问的 `direct` post-edit 测试门禁（`src/task/direct-evidence.ts`） |
| **安全边界与防 TOCTOU 保护路径** | Forge | `src/verification/protected.ts` 逐层 `lstat` + `realpath` + `ino/mtime/size` 校验、项目信任、Plan/Ask 只读模式、本地网关 Token + HttpOnly Cookie、公网 IP 固定防 SSRF（`src/web/network.ts`） |
| **上下文压缩、防翻页护栏与五维预算** | Pi + Forge | 自动/手动/可取消压缩；`src/task/inspect-guard.ts` 防止只读阶段整文件翻页撑爆上下文；时长、回合、工具调用、生成 Token 与费用五维预算限额（`src/task/budget.ts`） |
| **三层跨会话记忆** | Forge | `src/web/memory.ts`：`global / project / session` 三层记忆、四类标签、来源证据 `provenance` 与待审阅队列；`src/web/conversations.ts` 支持同项目旧会话按需引用 |
| **异步子 Agent 与 Git Worktree 隔离** | Forge | `src/web/subagents.ts` 与 `src/task/worktrees.ts`：只读探索/审阅 + 独立 worktree 补丁提案，人工审阅应用后主项目复验 |
| **SWE-bench 对照与补判流水线** | Forge | 外部 Docker Oracle、无 Key 补判与可复现评测工作流（`.github/workflows/swebench-*.yml`）；历史消融与陌生仓库复测均绑定各自提交快照，详见[评测证据](#评测证据) |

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

## 架构总览与设计取舍

Forge 的工程重点在 Pi 之上的**宿主控制面**，而不是再造一个模型循环或堆砌重型多 Agent DAG：

```mermaid
flowchart TD
  UI["Web 工作区 / Pi TUI"] --> GW["本机网关与会话控制面<br/>鉴权 · 项目执行锁 · 持久化 FIFO 队列"]
  GW --> Host["Forge 宿主控制层"]
  Host <--> Pi["Pi Coding Agent 1.4.0<br/>单主循环 · 工具往返 · 上下文压缩 · MCP / Skills"]
  Host --> Guard["确定性快通道护栏（默认开启）<br/>写时 AST/语法诊断 · DirectEvidenceGate · 五维预算 · 停滞检测"]
  Host --> Safety["安全与证据边界<br/>防 TOCTOU 保护路径 · 工作区指纹新鲜度 · 可选 Docker 沙箱 · 检查点恢复"]
  Host --> Opt["显式按需扩展（非默认）<br/>Planned 状态机 + 独立 Reviewer · 只读 SubAgent · Worktree 隔离 · 三层记忆"]
```

### 三条核心架构取舍

1. **单主循环默认，复杂编排按需**：代码场景有天然的强客观反馈（AST、单测、类型检查、Git diff），强模型在共享上下文的单循环内完成定位与修改效率最高；`Planned` 阶段状态机、独立 Reviewer 与 Git Worktree 提案隔离保留为显式按需入口，不强加给日常任务。
2. **快通道确定性护栏 + 按需追问，而非全程模型监督**：默认不注入常驻纪律提示词，也不默认挂独立 Reviewer；正常流程尽量零打扰，只在出现语法报错、漏测、未解决测试失败、Shell 改脏代码、循环停滞或超预算时，由宿主代码确定性拦截或触发 1-shot 追问。
3. **执行完成与外部验收分离，证据绑定当前工作区**：模型输出“已完成”不等于需求通过验收；配置检查与测试凭证绑定工作区指纹，外部编辑或 Shell 修改后自动失效，受保护文件基于执行前内容建基线并做防 TOCTOU 校验。

### 代码结构

| 目录 / 模块 | 职责 |
| --- | --- |
| `src/pi-cli.ts` | CLI 入口；接入 Pi TUI、身份与验证扩展 |
| `src/web/server.ts`、`src/web/routes-*.ts` | 本机 Web 网关、鉴权、会话生命周期、MCP/技能/设置/工作区路由与 SSE 推送 |
| `src/web/session-extensions.ts` | 挂接在 Pi 生命周期上的确定性护栏（写时诊断、`DirectEvidenceGate`、预算与停滞守卫） |
| `src/web/memory.ts`、`src/web/subagents.ts` | 三层跨会话记忆（`global/project/session` + 待审阅队列）与只读/Worktree 子 Agent 管理 |
| `src/web/ui/` | 浏览器工作台：聊天、历史会话、Git Diff、文件浏览、可控终端与任务中心 |
| `src/task/` | 任务状态机（`controller.ts`）、证据门禁（`direct-evidence.ts`）、防翻页护栏（`inspect-guard.ts`）、五维预算（`budget.ts`）、队列、检查点与 Worktree（`worktrees.ts`） |
| `src/verification/` | 写时语法诊断（`edit-diagnostics.ts`）、受影响测试发现与摘要（`test-discovery.ts`、`auto-verify.ts`）、防 TOCTOU 保护路径（`protected.ts`）与工作区指纹（`evidence.ts`） |
| `src/tools/command.ts`、`src/tools/sandbox.ts` | 验证与受控终端共用的有界命令执行器与可选 Docker 容器沙箱 |
| Pi Coding Agent SDK | 模型/工具回合、Provider、会话持久化、上下文压缩、MCP、Skills 与资源发现 |

## 运行约定

- **交付与验收分离**：实现结束统一标记为“已实现 · 需求未验收”（`result.status=implemented_unverified`）；配置检查通过与独立模型审阅通过分别记录，工作区变化后历史检查自动过期。详见[结果语义](docs/task-results.md)。
- **可选的规划与独立审阅**：默认保持 Adaptive 自适应执行；仅显式选择“规划并执行”时启用阶段编排与独立 Reviewer（标准上限 5 分钟 / 24 回合 / 120 工具 / 32K 输出 token / $4，见[审阅结果](docs/review-outcomes.md#中文)）。
- **受控并行与联网**：最多 3 个不同项目排队并行；普通 worker 无 shell、MCP 或嵌套委派权限（见[子 Agent 设计](docs/subagents.md)）。公网搜索与正文读取默认可用、无需 API Key，可在 **设置 → 工具** 开关。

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

仅接受 `verify`、`verifyRetries`、`protect` 与可选 `sandbox`（未知字段报错）；命令需项目信任，失败输出原样返回模型。`protect` 接受字面项目相对路径，执行前的用户脏改动作为基线，任何变更或无法完整观察都会阻止交付。`sandbox` 仅作用于 Forge 自身执行的验证与受控终端命令（不包裹 Pi 内置 Shell 工具）。详见 [Schema](forge-agent.schema.json) 与[使用说明](docs/usage.md)。

## 长任务与本机数据

新安装单段默认 90 分钟、240 回合、500 工具调用、300,000 生成 token、费用上限 $40（**设置 → 关于 → 执行预算** 提供四小时预设）。触及上限会保存状态并说明原因，点击继续开启新预算段且保留基线与修复计数。

数据默认在 `~/.forge-agent`（支持 `FORGE_AGENT_HOME` 及旧 `PFORGE_HOME` / `~/.pforge`）。Agent、MCP、扩展和命令拥有启动者系统权限，项目信任与 worktree 都不是 OS 沙箱。完整威胁模型见[安全边界说明（中文）](docs/security.zh.md)与英文版 [SECURITY.md](SECURITY.md)。

## 评测证据（区分工程验证、历史基线与当前版本实测）

为避免把旧版本分数或无模型单元测试读成当前版本的真实修复能力证明，以下三类证据严格分开记录：

### 1. 当前版本（`v0.3.2`）工程回归证据（无模型，不代表修复率）
- `npm run check`（4 矩阵 CI：Ubuntu/Windows × Node 22/24）：**68 个测试文件 / Ubuntu 1,026 条 · Windows 1,029 条测试**通过，验证写时诊断、顺序无关的 `DirectEvidenceGate` 与 Shell 改文件失效检测、TAP/Node 24 测试摘要解析、可选 Docker 容器沙箱、防 TOCTOU 保护路径、任务恢复、故障注入与打包安装。
- `web-ui-smoke`：独立无头浏览器工作流（开启 `pipefail` 并强校验 `result.json.passed === true`）验证本地 Web 工作台启动、鉴权、会话与页面渲染。

### 2. 真实模型对照实测（`a3a66a6` / `063fe73`）：Forge Direct vs 关闭 Direct 扩展对照组
在新一批基线与参考解均验证通过的 **3 个陌生仓库**（`mwaskom__seaborn-3010`、`pylint-dev__pylint-7080`、`django__django-17087`）上，于相同预算与模型（`gpt-6.2-sol` / `openai-responses` / `medium` / `repeat=2`）直接对比 **Forge Direct** 与 **Forge 关闭 Direct 扩展对照组**（历史运行标识 `bare-pi`，仍运行在相同 Forge Web 宿主/保护路径/预算内，关闭 Direct 扩展；详见[完整对照与调优报告](docs/evaluations/direct-vs-bare-pi-2026-12-24.md)）：

| 组别 | 提交 | 官方通过 | 误完成 | `PASS_TO_PASS` 回归 | 基础设施失败 | 总 Token | P50 耗时 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Forge Direct（优化前，含常驻提示词/工具） | `063fe73` | 4 / 6 | 2 | 0 | 0 | 3.16M | 158.0 s |
| **Forge Direct（默认不注入常驻提示，按需追问）** | **`a3a66a6`** | **4 / 6** | **2** | **0** | **0** | **1.98M (−37.3%)** | **123.6 s (−21.8%)** |
| Forge 关闭 Direct 扩展（历史标识 `bare-pi`） | `063fe73` | 4 / 6 | 2 | 0 | 0 | 1.51M | 95.6 s |

**实测结论**：
- 基于 trace 定位，我们先后修复了 3 个真实工程缺陷（`DirectEvidenceGate` 误追问、Django `tests/runtests.py` 与 `unittest_*.py` 适配、`pylint` 测试目录软链基线捕获）并删掉了常驻 `git log` 提示词与默认暴露的 `run_affected_tests`，使 Forge Direct 请求总 Token 下降 **−37.3%**、P50 耗时下降 **−21.8%**，且 6/6 全程 0 误追问、0 回归（另 `v0.3.2` 修复了测试顺序掩盖失败、Shell 改文件后沿用旧通过与 TAP 全跳过误判等机制边界，但未重跑付费模型）。
- **诚实边界**：在这 3 个陌生仓库上，两组官方通过率持平（均为 **4/6**：`seaborn` 2/2、`django` 2/2、`pylint` 0/2），且优化版请求 token 仍较关闭 Direct 扩展组高 31.1%（增量 95.7% 为缓存读取，定价未知）。Forge 的确定收益在**宿主执行治理与 fail-closed 护栏**（写时语法检查、post-edit 测试门禁、受保护测试基线、五维预算、可恢复检查点、可选 Docker 沙箱），而非宣称提高基础模型本身的解题上限。

### 3. 历史提交的真实模型评测基线（仅代表对应提交与模型）

**陌生仓库改造前后对照（`eacb62f` vs `1b32733`，2026-12-23 / 2026-12-24）**（`gpt-6.2-sol` / `openai-responses` / `medium`，3 个陌生仓库 × 每组 2 轮 = 每版 18 次执行，详见[前后对照报告](docs/evaluations/swebench-ablation-2026-12-24.md)、[基线报告](docs/evaluations/swebench-ablation-2026-12-23.md)与[18 次逐题失败归因](docs/evaluations/failure-attribution-2026-12-24.md)）：

| 指标 | Direct（前 → 后） | Planned-no-review（前 → 后） | Planned + 独立 Reviewer（前 → 后） |
| --- | ---: | ---: | ---: |
| 官方通过 | 2/6 → **2/6** | 2/6 → **2/6** | 2/6 → **1/6** |
| 正确且完成交付 | 2 → 2 | 2 → 2 | 2 → **0** |
| 误完成（完成但未通过） | 4 → 4 | 4 → 4 | 0 → 0 |
| 请求总 Token（含缓存） | 1.41M → 1.70M | 4.02M → **3.52M (−12.3%)** | 9.84M → **3.77M (−61.6%)** |
| `xarray-4094` 单题峰值 Token | 207K → 418K | 2.28M → **690K (−69.8%)** | 4.02M → **544K (−86.5%)** |
| P50 耗时 | 107.1 s → 124.1 s | 141.4 s → 180.0 s | 252.6 s → 240.1 s |

逐题失败归因结论：17/18 非空补丁均精准定位到目标文件且 0 例破坏 `PASS_TO_PASS`；`pytest-8906` 与 `sphinx-8506` 的未通过主要来自未公开精确报错文案与历史 AST 切分契约，而 `planned` 在 `xarray-4094` 上的 2 次未交付（1 次通过却误拦、1 次空补丁）全部源自 `behavior_plan` 交接门禁本身。`InspectReadGuard` 有效消除了 `inspect` 整文件翻页上下文爆炸（`planned` 总 Token **−61.6%**），但多子 Agent 审阅链路仍保持可选，默认路径坚持 **Adaptive/Direct**。

**早期五题三组消融（`e17f903` / `ee74e75`，2026-11-12）**（较早提交，`deepseek-flash`，5 道 issue × 每组 3 轮 = 45 次执行，详见[完整报告](docs/evaluations/swebench-ablation-2026-11-12.md)）：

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

[GitHub v0.3.2](https://github.com/sun-sh/forge-agent/releases/tag/v0.3.2) 提供可安装的 tgz 与 SHA-256；下载并核对后，可用 `npm install -g ./forge-agent-0.3.2.tgz` 安装，再运行 `forge-agent web`。尚未发布 npm registry 或桌面安装器；发布流程见[运行文档](docs/operations.md)。欢迎提供脱敏复现或参与[贡献](CONTRIBUTING.md)。

[MIT License](LICENSE)。感谢 [Pi](https://github.com/earendil-works/pi) 和本项目使用的开源依赖。
