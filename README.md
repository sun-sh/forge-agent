# Forge Agent

[English](README.en.md) · [快速启动](#快速启动) · [使用指南](docs/usage.md) · [评测记录](docs/evaluation.md)

[![CI](https://github.com/sun-sh/forge-agent/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/sun-sh/forge-agent/actions/workflows/ci.yml)
[![MIT License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

GitHub Release 安装包与 SHA-256：[最新发布](https://github.com/sun-sh/forge-agent/releases/latest) · [安全漏洞报告](https://github.com/sun-sh/forge-agent/security/advisories/new) · [贡献指南](CONTRIBUTING.md)

**让代码助手在本机改代码，你在浏览器里核对改了什么、测了什么、还有什么没过。**

Forge Agent 提供中文 Web 工作区和终端入口，可连接本地或远程模型。打开一个 Git 项目，交给它一条具体任务。

> 修复满 99 元免运费的边界错误，再跑一遍运费测试。

![Forge 工作区中，右侧 Git 差异把大于改为大于等于，交付卡列出运费测试与语法检查](docs/assets/workspace.png)

示例中，98 元仍收 8 元，99 元和 100 元免运费。可以点开 `shipping.cjs` 看改动，也可以从「执行记录」核对命令和输出。**如果运费测试失败，金额格式测试和语法检查都通过，交付仍会受阻。**

[查看失败现场](docs/assets/delivery-blocked.png) · [手机宽度下的交付卡](docs/assets/delivery-mobile.png) · [复现实验](docs/evaluations/direct-delivery-2026-12-27.md)

截图来自真实 Edge 浏览器。脚本模拟模型的工具选择和回复，Pi 实际编辑临时项目并执行 Node 测试，Forge 展示真实的 Git 差异与检查结果。

## 快速启动

准备 Git、npm 和 Node.js。推荐 **Node.js 24**，也支持 22.19+（22 系列）和 26+。Windows 和 Ubuntu 的 CI 使用 Node 22 和 24。日常对话还需要一个可用的模型服务。

```bash
git clone https://github.com/sun-sh/forge-agent.git
cd forge-agent
npm ci
npm run build
npm start
```

也可以从 [GitHub Releases](https://github.com/sun-sh/forge-agent/releases/latest) 下载同一版本的 `.tgz` 和 `.tgz.sha256`。在下载目录执行以下命令，按实际版本替换文件名。

```powershell
$package = "forge-agent-0.3.3.tgz"
$expected = ((Get-Content -LiteralPath "$package.sha256" -Raw -ErrorAction Stop).Trim() -split '\s+')[0]
if ((Get-FileHash -LiteralPath $package -Algorithm SHA256 -ErrorAction Stop).Hash -ine $expected) { throw "SHA-256 不匹配" }
npm install --global "./$package"
forge-agent web
```

Linux 上可以执行以下命令。

```bash
package=forge-agent-0.3.3.tgz
sha256sum --check "$package.sha256" && npm install --global "./$package" && forge-agent web
```

发布流程在 Windows 和 Ubuntu 验证安装包。分发渠道为 GitHub Releases，暂不提供 npm registry 版本或桌面安装器。

启动后会打开默认浏览器，默认监听 `http://127.0.0.1:4317/`。运行期间保持终端打开。

**想先看效果？** 没有可用模型时，在新对话里点「[查看交付示例](docs/assets/delivery-example.png)」。可以展开运费测试的失败与复测输出，查看修改了哪一行。示例是只读预录，查看时无需密钥，不会调用模型、执行命令或读写你的项目。

1. 点「添加模型服务」直接打开表单，或从「模型与设置」→「服务」进入。填写协议、服务地址和凭据，选择或填写模型 ID，测试后保存。本机免密钥服务可显式选择免密钥。
2. 选择项目，确认目录与信任范围。只想阅读代码可选 **Ask**，只想制定计划可选 **Plan**，允许修改和运行命令时选 **Agent**。
3. 发送任务，结束后打开「查看变更」与「执行记录」。确认具体需求是否满足，再决定是否保留补丁。

支持 OpenAI Chat Completions、Responses 和 Anthropic Messages 兼容接口。选择远程服务时，对话和相关代码上下文可能发往该服务。

**开发者可在本机复现。** 安装依赖后运行 `npm run test:direct`，依次执行 16 个交付场景和 36 个[测试目标检查](docs/evaluations/direct-targets-2026-12-28.md)。两组场景有重叠。安装了 Chrome、Chromium 或 Edge 时，可运行 `npm run test:web`，核对示例与实际测试输出，并在 `.forge-agent/web-audit/` 查看截图。两条命令都使用脚本模拟模型回复，无需模型凭据。

### 从终端使用

全局安装发布包后，或在源码目录执行 `npm link` 后，可以在目标项目中使用以下命令。

```bash
forge-agent doctor
forge-agent check
forge-agent -p "解释这个项目如何计算运费"
forge-agent web
```

直接执行 `forge-agent` 进入 Pi 终端界面。`check` 只运行项目验证。Web 的交付卡和任务中心属于浏览器工作流。

## 如何看交付结果

**Agent 默认自适应执行（Direct）**。Pi 管理模型与工具回合，Forge 记录本次变更、测试和项目检查。需要分阶段调研、规划、实现和独立模型审阅时，可从 Agent 旁的小箭头选择实验性的「规划并执行」（Planned）。

| 页面提示 | 可以判断什么 | 接下来可以做什么 |
| --- | --- | --- |
| 仍有测试失败、修改的测试未通过 | 后续即使有通过记录，原失败也可能尚未解除 | 查看执行记录，核对原环境、测试目标和筛选条件后复测 |
| 原失败用例未确认通过 | 复测可能跳过了原来失败的用例 | 检查跳过条件，确认原用例实际通过 |
| 部分改动待补测 | 例如运费和税金都改了，只验证了运费 | 按卡片列出的文件补测税金，或点「让 Agent 复查」 |
| 测试失败，改动归属待确认 | 观察到失败，但工作区基线不足以判断来源 | 对照执行记录和改动，复测失败目标 |
| 相关测试未确认、执行了 0 项测试或结果已过期 | 还缺当前改动的有效测试记录 | 核对候选文件，明确运行目标测试，或点「让 Agent 复查」 |
| 相关测试通过、配置中的相关测试通过 | 每个有明确关联的改动都匹配到至少一个通过的测试文件 | 检查用例实际验证的边界，留意未确认候选 |
| 配置检查通过 | 项目指定的命令已通过 | 查看命令内容，语法检查只能说明语法 |
| 需求未验收 | Forge 尚无法确认全部业务要求 | 审阅补丁，按原需求验收 |

Forge 按改动文件查找同名配对测试，也能识别部分 JS / TS 测试中的相对静态导入。仅在同一目录、跨包同名或只看到 `npm test` 成功都不足以确认目标。可信项目的 `verify` 若完整跑过当前版本的单个 Node 测试文件，可以补齐该目标，已有失败仍须由 Agent 复测。没有候选的新项目仍可结束。手动复查会再次调用模型，可能修改文件并产生费用。详见[结果字段与限制](docs/task-results.md#中文)。

## 配置验证与保护路径

在**目标项目根目录**创建 `forge-agent.json`，按项目实际脚本调整命令。也支持 `forge-agent.yaml` 和 `forge-agent.yml`。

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

- 项目信任后才运行验证。失败输出会原样返回给模型。`verifyRetries` 控制自动修复次数，默认 2，范围 0 到 5。
- `protect` 接受项目内的字面相对路径。执行前已存在的修改也进入基线。路径发生变化或无法完整核对时会阻止成功交付。保护检查不会阻止文件写入或自动回滚。
- 可选 `sandbox` 只作用于 Forge 管理的验证和受控终端命令。Pi 内置 Shell、MCP 和扩展仍可使用启动者的系统权限。对不可信仓库，请使用隔离容器、虚拟机或低权限账户。详见 [配置 Schema](forge-agent.schema.json) 和[安全说明](docs/security.zh.md)。

## 长任务与本机数据

可在「模型与设置」→「关于」调整执行预算，在任务中心查看中断原因、继续任务或审阅检查点。关闭 `npm start` 对应的前台进程会停止服务。后台运行、队列和恢复步骤见[运行手册](docs/operations.md)。

数据默认保存在 `~/.forge-agent`，可用 `FORGE_AGENT_HOME` 指定，兼容旧 `PFORGE_HOME` 和 `~/.pforge`。模型接入、工具、会话与上下文压缩由 [Pi](https://github.com/earendil-works/pi) 1.12.0 提供。Forge 负责 Web 工作区、任务状态、预算、验证与恢复。

## 证据与开发

- [交付回归](docs/evaluations/direct-delivery-2026-12-27.md)与[目标复测对照](docs/evaluations/direct-targets-2026-12-28.md)覆盖失败保留、跳过原用例、跨模块补测与修改后失效。预设回复只用于检验软件行为，不能衡量模型解题率。
- [2026 年 12 月 28 日 Pylint 真实模型复测](docs/evaluations/pylint-live-2026-12-28.md)在 `cc29c94` 上两组各跑 1 次。两份补丁均通过官方测试。Direct 仍有本地测试失败待确认，对照组因新增测试被评测拒收。两组完成且被接受的交付均为 **0/1**。后续提示调整只做了离线验证。
- [2026 年 12 月 24 日真实模型对照](docs/evaluations/direct-vs-bare-pi-2026-12-24.md)在 3 个仓库各重复 2 次。优化后的 Direct（`a3a66a6`）与关闭 Direct 扩展的 Forge 对照组（`063fe73`）各通过 **4/6**，各有 2 次结束但未解决。两组都使用 Forge 宿主。
- 其他历史记录包括[三组基线](docs/evaluations/swebench-ablation-2026-12-23.md)、[相同题集复测](docs/evaluations/swebench-ablation-2026-12-24.md)、[逐题失败分析](docs/evaluations/failure-attribution-2026-12-24.md)和[早期五题对照](docs/evaluations/swebench-ablation-2026-11-12.md)。[真实模型工作流](.github/workflows/swebench-real.yml)需要服务凭据，[补判工作流](.github/workflows/swebench-regrade.yml)使用保留的补丁。

```bash
npm run check
npm run test:direct
npm run test:web
npm run pack:check
```

`npm run test:web` 会检查浏览器能否显示中文。若截图中的汉字变成方框，请在运行浏览器的系统上安装中文字体（Ubuntu 可用 `fonts-noto-cjk`）。构建、工作区和交付卡检查均通过后，汇总报告 `.forge-agent/web-audit/result.json` 才会写入 `passed: true` 和 `stage: "complete"`。

`npm run pack:check` 会生成带 SHA-256 校验文件的安装包。包内文档和截图可离线查看，源码链接指向打包时检出的 Git 提交。全新安装检查和发布条件见[运行手册](docs/operations.md#升级与发布)。

[文档目录](docs/README.md) · [架构总览](docs/architecture.zh.md) · [架构深读](docs/architecture-deep-dive.md) · [版本变更](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [MIT](LICENSE)
