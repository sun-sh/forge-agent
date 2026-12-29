# Forge Agent

[简体中文](README.md) · [Start locally](#start-locally) · [User guide](docs/usage.en.md) · [Evaluation records](docs/evaluation.md)

[![CI](https://github.com/sun-sh/forge-agent/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/sun-sh/forge-agent/actions/workflows/ci.yml)
[![MIT License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

GitHub release package and SHA-256: [latest release](https://github.com/sun-sh/forge-agent/releases/latest) · [report a vulnerability privately](https://github.com/sun-sh/forge-agent/security/advisories/new) · [contributing](CONTRIBUTING.md)

**Ask an agent to edit a local project. Review the diff, the tests it ran and any failures that still need attention in your browser.**

Forge Agent provides a Chinese-language Web workspace and a terminal client. Connect a local or remote model, open a Git repository and give it a concrete task.

> Fix free shipping for orders of exactly ¥99 and rerun the shipping tests.

![The Git diff changes greater-than to greater-than-or-equal. The delivery card lists the shipping test and a separate syntax check.](docs/assets/workspace.png)

An order of ¥98 still costs ¥8 to ship. Orders of ¥99 and ¥100 ship free. Click `shipping.cjs` to inspect the change or open **执行记录** to inspect the commands and output. **If the shipping test fails, passing currency formatting and syntax checks still leave delivery blocked.**

[See the failed run](docs/assets/delivery-blocked.png) · [Mobile layout](docs/assets/delivery-mobile.png) · [Reproduce the example](docs/evaluations/direct-delivery-2026-12-27.md)

These screenshots come from Edge. A local script supplies the model's tool choices and replies. Pi edits a temporary project and runs real Node tests. Forge displays the resulting Git diff and checks.

## Start locally

Install Git, npm and Node.js. **Node.js 24** is recommended. The package also accepts Node 22.19+ in the 22.x line and Node 26+. CI runs Node 22 and 24 on Windows and Ubuntu. For interactive use, connect a model provider.

```bash
git clone https://github.com/sun-sh/forge-agent.git
cd forge-agent
npm ci
npm run build
npm start
```

You can also download the `.tgz` and matching `.tgz.sha256` from [GitHub Releases](https://github.com/sun-sh/forge-agent/releases/latest). Run these commands in your download directory and adjust the filename for your version.

```powershell
$package = "forge-agent-0.3.3.tgz"
$expected = ((Get-Content -LiteralPath "$package.sha256" -Raw -ErrorAction Stop).Trim() -split '\s+')[0]
if ((Get-FileHash -LiteralPath $package -Algorithm SHA256 -ErrorAction Stop).Hash -ine $expected) { throw "SHA-256 mismatch" }
npm install --global "./$package"
forge-agent web
```

On Linux, run the following commands.

```bash
package=forge-agent-0.3.3.tgz
sha256sum --check "$package.sha256" && npm install --global "./$package" && forge-agent web
```

The release workflow validates the package on Windows and Ubuntu. Distribution is through GitHub Releases. An npm registry package and a desktop installer are outside the current scope.

The server opens your browser and listens on `http://127.0.0.1:4317/` by default. Leave the terminal open while you work.

**Want a preview first?** If no model is available, click [**查看交付示例**](docs/assets/delivery-example.png) in a new chat. Expand the failed shipping test and the rerun, then inspect the one-line fix. This read-only recording needs no key. Viewing it never calls a model, runs commands or accesses your project.

1. Click **添加模型服务** to open the form directly, or go to **模型与设置 → 服务**. Enter the protocol, base URL and credentials. Select or enter a model ID, test the connection and save. Local providers can explicitly use keyless mode.
2. Select a project and review its trust settings. Choose **Ask** to explore the code, **Plan** to draft a plan, or **Agent** to allow edits and commands.
3. Send the task. Open **查看变更** for the diff and **执行记录** for the execution record. Check the patch against the original request before accepting it.

Supported protocols include OpenAI Chat Completions, Responses and Anthropic Messages. A remote provider may receive your prompts and relevant code.

**Reproduce the checks locally.** After installing dependencies, run `npm run test:direct` for the 16 delivery scenarios followed by 36 [test target checks](docs/evaluations/direct-targets-2026-12-28.md#english-summary). The suites overlap. With Chrome, Chromium or Edge installed, run `npm run test:web` to compare the preview with actual test output and generate screenshots in `.forge-agent/web-audit/`. Both commands use scripted model replies and need no model credentials.

### Use the terminal

Install a release globally or run `npm link` from the source checkout. Then run these commands in the target project.

```bash
forge-agent doctor
forge-agent check
forge-agent -p "Explain how this project calculates shipping fees"
forge-agent web
```

Run `forge-agent` alone for Pi's terminal UI. `check` runs configured project verification only. Delivery cards and the task center belong to the Web client.

## Read a delivery card

**Agent starts in adaptive mode (Direct)**. Pi handles model and tool turns. Forge records observed changes, test commands and configured checks. For staged inspection, planning, implementation and independent model review, open the arrow beside Agent and choose the experimental **规划并执行** (Planned) workflow.

| What you see | What it means | What to do |
| --- | --- | --- |
| 仍有测试失败 or 修改的测试未通过 | An earlier failure can remain unresolved after a later pass | Check the execution log and rerun the same target in the original environment with the original filters |
| 原失败用例未确认通过 | The rerun may have skipped the original failing case | Check skip conditions and verify that the original case actually passed |
| 部分改动待补测 | For example, shipping and tax changed but only shipping was tested | Run the listed tax tests or select **让 Agent 复查** |
| 测试失败，改动归属待确认 | The host saw a failure but lacks a reliable baseline to attribute the change | Compare the execution log with the changes and rerun the failed target |
| 相关测试未确认, 执行了 0 项测试 or 测试结果已过期 | Relevant test evidence is missing or stale | Check the suggested file, run the target explicitly or choose **让 Agent 复查** |
| 相关测试通过 or 配置中的相关测试通过 | Each change with an explicit test relationship has at least one matching passing test file | Check the cases that actually ran and any remaining candidates |
| 配置检查通过 | The configured commands passed | Check the scope of each command. A syntax check establishes syntax only |
| 需求未验收 | Full behavioral acceptance remains open | Review the diff against the original requirements |

Forge looks for paired filenames per change and recognizes some relative static imports in JS and TS tests. A shared directory, a name in another package or a successful `npm test` alone cannot identify a target. A trusted project's complete, current, single-file Node check can supply a missing target. The Agent must still rerun an earlier failure. A new project with no candidates can finish. A manual recheck calls the model again and can edit files or incur charges. See [result fields and limits](docs/task-results.md#english).

## Configure verification and protected paths

Create `forge-agent.json` in the **target project root**. Use commands supported by that project. `forge-agent.yaml` and `forge-agent.yml` are also supported.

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

- Project verification requires trust. Forge returns failure output verbatim to the model. `verifyRetries` bounds automatic repairs from 0 to 5, with a default of 2.
- `protect` accepts literal project-relative paths. The initial baseline includes existing edits. Changed or incompletely observed paths block successful delivery. The check does not prevent writes or roll them back.
- Optional `sandbox` settings apply only to Forge-managed verification and controlled terminal commands. Pi's built-in shell, MCP and extensions can still use the launching account's permissions. Use a container, VM or restricted account for untrusted code. See the [configuration schema](forge-agent.schema.json) and [security boundary](SECURITY.md).

## Long tasks and local data

Adjust the execution budget in **模型与设置 → 关于**. Use the task center to inspect interruptions and continue work. Closing the foreground process started by `npm start` stops the service. See [operations](docs/operations.md) for background service, queue and recovery instructions.

Local data defaults to `~/.forge-agent`. Set `FORGE_AGENT_HOME` to override it. Legacy `PFORGE_HOME` and `~/.pforge` remain supported. [Pi](https://github.com/earendil-works/pi) 1.12.0 owns model access, tools, sessions and compaction. Forge provides the Web workspace, task state, budgets, verification and recovery.

## Evidence and development

- [Delivery regression tests](docs/evaluations/direct-delivery-2026-12-27.md) and [targeted reruns](docs/evaluations/direct-targets-2026-12-28.md#english-summary) cover unresolved failures, skipped cases, partial testing across modules and stale results. Scripted responses test product behavior. They cannot measure a model's ability to fix bugs.
- In the [December 28, 2026 Pylint rerun](docs/evaluations/pylint-live-2026-12-28.md#english-summary) on `cc29c94`, both patches passed official grading. Direct stopped with unresolved local failures. The control added a test, violating the evaluator's integrity rule. Each arm delivered **0/1** completed, accepted patches. Subsequent prompt changes have only been checked offline.
- In the [December 24, 2026 live comparison](docs/evaluations/direct-vs-bare-pi-2026-12-24.md), tuned Direct (`a3a66a6`) and Forge with Direct extensions disabled (`063fe73`) each resolved **4/6** attempts across three repositories with two repetitions. Each finished two unresolved attempts. Both arms used the Forge host.
- See the [three-arm baseline](docs/evaluations/swebench-ablation-2026-12-23.md), [paired rerun](docs/evaluations/swebench-ablation-2026-12-24.md), [failure analysis](docs/evaluations/failure-attribution-2026-12-24.md) and [earlier five-task comparison](docs/evaluations/swebench-ablation-2026-11-12.md). The [live workflow](.github/workflows/swebench-real.yml) requires provider credentials. The [regrading workflow](.github/workflows/swebench-regrade.yml) uses retained patches.

```bash
npm run check
npm run test:direct
npm run test:web
npm run pack:check
```

`npm run test:web` checks that the browser can render Chinese text. If screenshots show boxes, install a Chinese font on the browser host (for example, `fonts-noto-cjk` on Ubuntu). The summary in `.forge-agent/web-audit/result.json` sets `passed: true` and `stage: "complete"` only after the build, workspace and delivery card checks all pass.

`npm run pack:check` creates a tarball and SHA-256 file. Packaged docs and screenshots work offline. Source links point to the checked-out Git commit. See [operations](docs/operations.md#english) for clean installation checks and release requirements.

[Documentation](docs/README.md) · [Architecture](docs/architecture.md) · [Architecture deep dive in Chinese](docs/architecture-deep-dive.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [MIT](LICENSE)
