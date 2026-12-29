# Forge Agent 架构总览

Forge Agent 是一个基于 Pi Coding Agent 1.12.0 的本机 coding agent。Pi 负责模型与工具回合、Provider、会话、上下文压缩、MCP、Skills 和资源发现；Forge 负责 Pi 上方的任务宿主层和 Web 产品。

设计目标是让本机编码任务的执行、验证、权限和恢复都有据可查。Forge 用可复查的工作区和测试证据决定任务能否交付，最终仍由用户对照需求验收。

## 总体结构

```mermaid
flowchart TD
  Browser["浏览器 · src/web/ui/"] --> Gateway["本机网关 · src/web/server.ts"]
  CLI["终端入口 · src/pi-cli.ts"] --> Main["Pi 终端界面"]
  Gateway --> Session["Pi AgentSession"]
  Main --> Session
  Gateway --> Task["Forge 任务策略 · src/task/"]
  Task -->|通过会话协调执行| Session
  Session -->|发出执行事件| Task
  Gateway --> Verify["Forge 验证 · src/verification/"]
  CLI --> Verify
  Session -->|通过扩展触发验证| Verify
  Session --> Runtime["Pi 模型与工具回合、会话、MCP、Skills"]
```

Web 网关负责把 Pi 会话接入 Forge 的任务策略并向浏览器报告结果。CLI 复用 Pi 的终端界面和 Forge 验证扩展。交付卡和任务中心属于 Web 客户端。

## Forge 与 Pi 的边界

| 责任 | Pi | Forge |
| --- | --- | --- |
| 模型请求和流式响应 | 负责 | 适配 Web 状态 |
| 工具分发和 Agent loop | 负责 | 通过模式策略限制工具暴露 |
| Provider、认证和模型目录 | 负责 | 提供第三方服务配置界面 |
| 会话树、压缩和历史 | 负责 | 按项目组织会话并提供浏览器视图 |
| 项目信任 | 保存并判定信任 | 在 Web 与验证入口应用当前信任状态 |
| MCP、Skills、扩展和资源发现 | 负责 | 提供 Web 管理和产品边界 |
| 任务阶段和恢复 | 不负责 | 负责 |
| 验证、保护路径和完成门禁 | 不负责 | 负责 |
| 队列、项目占用和子任务 | 不负责 | 负责 |

Pi 负责模型和工具如何执行，Forge 负责本机任务如何启动、验证、交付和恢复。任务策略通过 Pi 会话和扩展事件工作。

## 主要源码目录

| 路径 | 职责 |
| --- | --- |
| src/pi-cli.ts | CLI 入口，接入 Pi TUI、身份和验证扩展 |
| src/web/server.ts | 本机 Web 网关、API、会话创建和执行生命周期 |
| src/web/ui/ | 浏览器客户端：聊天、历史、设置、项目、工作区和任务进度 |
| src/task/controller.ts | Planned 任务状态机：Inspect → Plan → Implement → Verify → Review |
| src/task/ | 任务状态、预算、队列、持久化、上下文、检查点、时间线和子 Agent |
| src/verification/ | 验证命令、工作区版本证据、受保护路径和信任约束 |
| src/tools/command.ts | 验证与本机终端共用的有界命令执行器 |
| src/web/providers.ts | 第三方模型服务和模型配置适配 |
| src/web/memory.ts | 全局、项目、会话记忆和用户审阅候选 |
| src/web/mcp.ts | MCP 配置、探测、OAuth 和生命周期适配 |

## 两种执行路径

### Agent 自适应执行

这是默认路径。Forge 创建任务封套并记录预算、工具活动、文件产物和当前状态；Pi 在其中继续执行原生模型/工具回合。它适合普通编码任务和问答，不额外强制 Planner 或 reviewer。

Web 端在 Pi 会话即将结束和最终收尾时复用 `collectWebDirectEvidence`。它对照任务开始时的 Git 基线，从当前分支的工具回执提取显式测试目标，按命令分别核对工作区版本。其他测试通过不能消除尚未复测的失败。失败阻断交付，缺少相关证据则保留可复查的 `needs_test_evidence`。参见[结果规则](task-results.md#中文)和[新旧版本对照](evaluations/direct-delivery-2026-12-27.md)。

### Planned 规划并执行

只有用户明确选择时才启用：

Inspect → Plan → Implement → Verify → Review → Complete / Needs attention

Forge 控制阶段转换和证据门禁，Pi 仍然执行每一次模型与工具回合。Planned 和独立 reviewer 目前是实验能力，真实评测尚未证明它们普遍提高编码交付质量。

## 完成判定

Forge 分开报告执行、验证和需求验收。

| 观察到的状态 | Forge 如何报告 |
| --- | --- |
| 模型回合结束 | 开始收尾，等待当前工作流适用的检查 |
| 配置检查失败、保护路径变化或关键状态保存失败 | 阻止正常交付并保留失败信息 |
| Direct 有未解决的改动后测试失败 | 阻断交付，要求复测原失败目标 |
| Direct 有缺失或过期的测试证据 | 标记证据缺口，允许完成执行并由用户发起复查 |
| Planned 独立审阅返回结构化结果 | 将审阅和验证分别报告，审阅阻断时保留具体原因 |
| 适用的门禁通过并产生改动 | 交付给用户检查，需求状态仍为未验收 |

工作区变化后，原有验证结果会标为过期或未确认。宿主保留当前证据与历史记录的区别，便于追溯。对外接口和兼容字段见[结果语义](task-results.md#中文)。

## 进一步阅读

- [架构深读](architecture-deep-dive.md)
- [结果语义](task-results.md#中文)
- [使用指南](usage.md)
- [English architecture map](architecture.md)
