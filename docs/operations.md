# 运行、存储与升级 / Operations and upgrades

## 前台与后台

源码安装先执行 `npm ci` 和 `npm run build`。`npm start` 启动前台 Web 网关；关闭浏览器不会停止任务，关闭网关进程会停止执行。需要脱离启动终端时，先退出前台网关，再执行：

```bash
node dist/pi-cli.js service start
node dist/pi-cli.js service status
node dist/pi-cli.js service stop
```

使用 `npm link` 或安装 tarball 后，可把 `node dist/pi-cli.js` 替换为 `forge-agent`。启动支持 `--port 4317` 和 `--no-open`；后台进程不会注册为操作系统开机服务。一个 Forge home 只有一个 Web owner，不能同时运行前台与后台网关。

后台日志在 `FORGE_AGENT_HOME/web/service.log`，实例记录在 `web/service.json`。状态检查核对回环地址和健康接口的随机实例 ID；停止通过认证 API 完成，不根据保存的 PID 杀进程。日志不主动输出 Web token，但会话、工具输出和错误仍可能含项目敏感信息。

## 队列与中断

先完成会话第一轮，使 Pi 保存会话文件，再用 `/queue 任务内容` 排队。无参数的 `/queue` 打开任务中心。队列目前接受文本任务，固定排队时的项目、会话、模型、推理强度与流程；不会复制聊天框里的图片或其他附件。任务开始前重新检查模型可用性、会话状态和项目信任。

任务中心可直接添加任务，并显示运行数和等待原因。队列最多同时执行 3 个不同项目，同一真实项目及会话保持顺序；忙碌项目等待时，其他项目可以运行。运行项可以在任务中心或对应会话独立停止。浏览器关闭后继续运行；停止服务会停止活跃执行，保留未开始任务。重启时 `running` 转为 `interrupted`，不会自动重试；`queued` 在重新启动且可执行时继续。“重新排队”创建新记录，先检查当前状态；旧失败或取消记录保留。详见 [多任务调度](task-scheduling.md)。

队列最多保留 500 项元数据，待处理项最多 100 个。`tasks/queue.json` 不可读时拒绝启动并保留原文件；保存失败时停止队列准入并显示诊断。不要在网关运行时手工编辑该文件。

## 生产行为基线与恢复

新建且配置 `verify` 的 Planned Web 变更任务先由父 Pi 会话实际执行冻结检查，再进入实现；这与历史断网容器无模型诊断是两条路径。预期复现失败可以是完整基线观测；边界/回归失败或回执不完整至多触发一次全新只读诊断。仅允许带宿主核对源码引文的更正，检查数量、顺序 ID、类型、shell、需求引用不变且超时不增大；原方案/回执保留，替换方案必须先重跑再实现。引文存在不证明相关性，失败/前后变化也不自动证明代码缺陷。

实现前中断后，明确继续须仍匹配首次准入的工作区 digest/scope，原始、替换、中断及恢复执行合计最多四次基线准入。中断的基线变为 unconfirmed；中断的诊断变为 unavailable 且单次机会已消耗。工作区变化/无法观测或准入耗尽时，先检查当前文件再开始新任务，不要编辑持久化标记来恢复“通过”。实现开始后仅刷新候选检查和配置验证，不重设计或补造基线；缺失/无效基线即便静态 ready 仍阻断。`task.result.behaviorCalibration` 展示派生状态，详见[结果协议](task-results.md#behavioral-receipt-gate)和[校准契约](behavior-calibration.md#production-calibration)。

此流程不增加配置键，自适应、只读、未配置验证及 CLI 既有职责不变。Shell 仍具有启动用户的 OS 权限，不构成系统沙箱。旧评测报告保持原样，不能用历史数字证明新生产代码；新运行证据由独立报告记录。

## 检查点与 worktree

模型阶段完成后，统一收尾服务还会封存检查点、恢复模式并确认任务索引写入。成功在这道边界前保持 pending；失败保留验证报告，同时将会话与任务标为失败。计数快照最多每秒合并一次，阶段、警告、停止和终态及时保存；进程突然退出可能丢失最后一个窗口内的用量。任务索引会跳过尚未执行的旧快照，并记录实际写次数和字节数。存储永久失败无法保证终态写入，必须先修复存储再检查已有文件，不能直接相信旧成功记录。这里没有 Pi 日志与索引之间的跨文件事务。

可信 Git 仓库根目录中的 Agent 执行会在开始前记录工作文件、HEAD 和暂存区指纹，收尾时封存。右侧“变更 → 执行检查点”展示按次执行的差异；撤销恢复执行前内容，保留已有脏改动和暂存内容，不执行 `git reset`。HEAD/暂存区变化、之后的文件修改或过期 revision 会阻止自动撤销。只会处理检查点收集范围内的文件；外部编辑与 Agent 编辑若同时发生，不能保证准确区分作者。

已知敏感路径、忽略文件、链接和超限文件不入快照；每次快照最多 1,500 个文件、32 MB，单文件 2 MB。未封存和写入中断的检查点不能自动恢复。恢复是逐文件、带落盘日志的操作，不是跨文件原子事务；中断后应检查已处理文件，再人工处理余项。

可写子 Agent 位于 `worktrees/<parent-id>/<child-id>`，只提供普通读取与编辑工具。修改先封存为 proposal，用户在右侧选择应用；它不会自动合并分支或运行 shell。应用前会核对主项目当前内容并建立新的撤销检查点；应用后请重新执行项目验证。清理独立目录保留 proposal 和子会话。

检查点和 worktree 目前没有全局容量回收。项目内容快照可能包含未识别的敏感数据，home 应视为私有数据目录。定期审阅和清理已停止任务的 worktree；清理快照前先备份，相关历史入口之后可能失效。检查点不能替代项目备份或 OS 隔离。

## 存储与兼容

| 内容 | `FORGE_AGENT_HOME` 下的位置 |
| --- | --- |
| 模型、凭据和 Pi 配置 | `models.json`、`auth.json`、`settings.json`、`mcp.json` 等 |
| Pi 会话与内部子会话 | `sessions/`、`subagents/` |
| 项目索引和本机授权 | `web/projects.json`、`web/access-token` |
| 任务索引和 FIFO | `tasks/index.json`、`tasks/queue.json` |
| 检查点内容与日志 | `checkpoints/<id>/manifest.json`、`objects/` |
| 可写子任务目录 | `worktrees/<parent-id>/<child-id>/` |
| 手工及已接受记忆 | `memory/` 和 Pi 会话自定义条目 |
| 待审阅记忆 | Pi 会话中的 `forge.memory-candidate` 条目 |

默认 home 为 `~/.forge-agent`；`PFORGE_HOME`、`~/.pforge`、旧配置名称和会话标识保持兼容。新队列、服务记录与检查点使用版本 1 schema；不会为了升级覆盖既有模型或凭据。分叉会话保留对话和已有参考记忆，但不继承原会话的子任务、检查点和待审阅候选所有权。

## 浏览器检查报告

页面文字能被读取时，截图里的汉字仍可能显示成方框。工作区检查在第一张截图前，用页面字体分别绘制“运费测试”四个字。若出现空白、缺字标记或重复图形，检查会失败。这个抽样只验证常用字的显示。Web 和发布工作流会在 Ubuntu 上安装 `fonts-noto-cjk`。本机遇到同样的问题时，请在运行浏览器的系统上安装中文字体，再运行 `npm run test:web`。

`npm run test:web` 依次构建项目、检查 Web 工作区、检查 Direct 交付卡。在 `.forge-agent/web-audit/result.json` 中，只有本次三个阶段都成功才会写入 `passed: true` 和 `stage: "complete"`。失败或中断时，`stage` 标出停留的阶段（`build`、`workspace` 或 `delivery`）。`workspace.json` 和 `delivery.json` 只记录各自的检查。排查问题时请结合命令退出码与本次运行日志。

## 升级与发布

1. 停止前台或后台服务，检查队列中的未开始任务和未应用 proposal。
2. 备份 Forge home 和项目；备份含凭据，不要提交 Git 或公开分享。工作目录内的 Git worktree 还关联主仓库元数据，恢复时应一起核对。
3. 更新源码后执行 `npm ci`、`npm run check` 和 `npm run pack:check`，再启动服务。
4. 核对原模型、项目、历史和任务状态。回退版本前先停止队列；旧版本可能不展示新记录，不要据此删除数据。

`npm run pack:check` 生成 `.forge-agent/packages/forge-agent-<version>.tgz` 和 SHA-256 文件。它会解开最终安装包，检查文件清单、文档相对路径、CLI 启动和测试导入发现。运行 `npm run pack:check -- --install` 可在临时目录从该包全新安装依赖，并检查消费者 lockfile 中的生产依赖审计。要全局安装，请执行 `npm install -g /path/to/package.tgz`。

打包脚本只修改临时副本。文档与截图保留相对路径，可离线查看。指向包外源码、测试、脚本、工作流和评测样本的链接会指向 GitHub 上当前检出提交的对应文件，需要联网。链接不包含未提交的修改。源码压缩包没有 Git 元数据时，这些位置会显示仓库路径。直接执行 `npm pack` 不包含上述链接处理和检查。

普通 CI 在 Windows 和 Ubuntu 上用 Node 22、24 运行常规检查、依赖审计、Direct 场景和打包检查。Ubuntu + Node 24 还从 tarball 全新安装并审计消费者生产依赖。每个 PR 都运行浏览器工作区和交付卡检查。

工作流中的 GitHub Actions 固定到完整提交哈希，保留版本注释便于审阅。Dependabot 提交依赖升级，主分支按常规 PR 流程验证。只有实际发布任务需要仓库内容写权限。

维护者发布时先调整 `package.json` 和 lockfile 的版本号，把本次变更从 Unreleased 移入 `CHANGELOG.md` 的 `## <version> — YYYY-MM-DD` 小节。合并后在 `master` 手动触发 `release.yml`，确认工作流运行在待发布提交上。手动运行只保存产物。检查通过后，在同一提交创建并推送 `v<version>` 标签。

标签运行在两平台用 Node 24 重新检查、执行 Direct 场景和全新安装，Ubuntu 也执行 Web 浏览器检查。标签版本、变更日志、默认分支来源和校验和通过后，工作流根据版本变更记录发布 Ubuntu 生成的 tarball 和 SHA-256 文件。发布后从 GitHub 下载实际文件，复核 SHA-256、安装和 `forge-agent --version`。分发渠道是 GitHub Releases，暂不提供 npm registry 版本或桌面安装器。安装会按依赖声明向 npm registry 解析依赖，审计结果以检查时间为准。

## English

Build from source with `npm ci` and `npm run build`. `npm start` owns a foreground gateway. For a detached process, stop it first and run `node dist/pi-cli.js service start|status|stop` (or the installed `forge-agent` command). One home has one gateway owner. This is not an OS startup service. Status and stop validate the live loopback instance; they never kill an arbitrary saved PID.

After the first turn has persisted, add text tasks in the task center or use `/queue task text`. Model, effort and workflow are frozen. Up to three different projects run concurrently; each canonical project/session is serialized and rechecks trust and availability. Busy projects do not block others. Running jobs can be stopped independently. Browser closure does not stop execution. Restart preserves queued jobs and interrupts started ones. Explicit requeue inspects current state instead of replaying tools. Limits are 100 pending and 500 retained records. Invalid persistence is preserved and fails closed.

Host success stays pending until checkpoint sealing, mode restoration and task-index confirmation finish. Finalization errors preserve historical checks while failing the execution. Counters coalesce for up to one second; critical boundaries persist immediately and flush before completion. A crash can lose the last counter window. The index skips superseded pending snapshots and exposes write counts/bytes internally. Permanent storage faults cannot promise durable failure recording or a cross-file transaction.

Trusted Git roots support bounded working-file checkpoints and selected-file undo without resetting HEAD or the index. Dirty baseline content is preserved. Conflicts, stale revisions, HEAD/index changes, links and interrupted writes block unsafe recovery. Writes are journaled per file, not atomic across files. Snapshots exclude ignored/known sensitive paths, links and files over 2 MB, and are bounded to 1,500 files/32 MB. There is no global retention quota yet. Treat snapshots as private project data, not backups.

Writable children use detached worktrees and produce sealed proposals for explicit review and selective application. They cannot run shell or verify the project. Application checks current main-project content and creates an undo checkpoint; run project verification afterward. Removing the worktree preserves the proposal/transcript. Ordinary forks do not inherit ownership of children, checkpoints or pending memory.

Before upgrading, stop the gateway, inspect queued work and unapplied proposals, and privately back up the home and projects. Keep associated worktree Git metadata consistent. Update, install dependencies, run checks/package validation, restart and verify existing configuration/history. Stop the queue before downgrading; older versions may not understand new versioned records. Legacy home/config aliases remain supported and credentials are not replaced.

`npm run pack:check` creates the tarball and a SHA-256 file under `.forge-agent/packages/`. It extracts the final archive and checks packaged assets, relative documentation paths, CLI startup and test import discovery. Run `npm run pack:check -- --install` for a clean install in a temporary directory and audit the installed consumer lockfile’s production dependency tree. Install globally with `npm install -g /path/to/package.tgz`.

Only the staged copy changes. Packaged documents and images keep relative paths for offline use. Links to source files, tests, scripts, workflows and evaluation fixtures outside the package open the checked-out commit on GitHub. These links require network access and omit uncommitted edits. A source archive without Git metadata displays repository paths instead. Plain `npm pack` skips these link changes and checks.

CI runs regular checks, dependency audits, Direct scenarios and package checks on Windows and Ubuntu with Node 22 and 24. Ubuntu with Node 24 also performs a clean tarball install and audits the consumer production tree. The workspace and delivery browser checks run for every pull request.

Workflows pin GitHub Actions to full commit hashes with version comments. Dependabot proposes updates through the normal PR checks. Repository contents write permission is limited to the release publishing job.

For a release, update the version in `package.json` and its lockfile and move the shipped changes from Unreleased to a dated `## <version> — YYYY-MM-DD` section in `CHANGELOG.md`. After merging, dispatch `release.yml` on `master` and verify its commit. This preflight only stores artifacts. After it passes, create and push `v<version>` at that commit.

A tag run repeats the regular checks, Direct scenarios and clean installs on both platforms with Node 24 and runs the browser checks on Ubuntu. Publication requires a matching changelog and tag, ancestry from the default branch and a verified checksum. The GitHub Release contains the versioned notes and the Ubuntu tarball and checksum. Download the published files and verify their SHA-256, installation and `forge-agent --version`. GitHub Releases is the distribution channel. An npm registry package and a desktop installer are outside the current scope. Consumers resolve runtime dependencies from the npm registry. Audit results describe the dependency tree at the time of the check.

Service status reads retry only transient OS sharing errors with bounded backoff (six attempts). Malformed records remain explicit failures and never authorize a PID-based kill. Service metadata uses atomic replacement; Windows verification cancellation launches process-tree termination asynchronously so the host can continue publishing state.

Integration test deadlines are separate from runtime limits: the dynamic MCP lifecycle case has a 60-second total budget; workspace-evidence end-to-end lifecycles allow 120 seconds for multiple bounded parent/check operations and Git/worktree setup. Their 45-second parent-run and 20-second verification waits remain unchanged. Working-mode tests keep 15 seconds for ordinary settlement and allow 30 seconds specifically for resumed implementation → verification → independent review → sealing, under a 60-second lifecycle budget; timeout diagnostics include the phase and active tools. This does not increase production task, model, transport or command limits.

The browser can expose the correct page text while drawing empty boxes. Before the first screenshot, the workspace check draws the four characters in “运费测试” individually with the page font. It rejects blank, missing or repeated glyphs. This samples common characters only. The Web and release workflows install `fonts-noto-cjk` on Ubuntu. If this check fails locally, install a Chinese font on the browser host and rerun `npm run test:web`.

`npm run test:web` builds the project and checks the workspace and the Direct delivery card in sequence. Only a successful run of all three stages sets `passed: true` and `stage: "complete"` in `.forge-agent/web-audit/result.json`. A failure or interruption leaves the current stage (`build`, `workspace` or `delivery`) in the report. The separate `workspace.json` and `delivery.json` cover their own checks. Use the command exit code and the current run's logs when troubleshooting.

### Production baseline recovery

For new configured Planned Web changes, the parent Pi runs native baseline checks before implementation. Expected reproduction failures can be observed evidence; failed boundary/regression checks or incomplete baselines admit one fresh reader-only diagnosis. Source-quote-validated corrections must preserve check count, ordered IDs, kinds, shells and request anchors without increasing timeouts. Original plans/receipts remain; replacements execute again before implementation. Source presence cannot establish relevance, and comparisons are observations rather than defect proof.

Before implementation, explicit continuation requires the first admitted workspace digest/scope and shares at most four total baseline admissions, including original, replacement and interrupted runs. Interrupted baselines become unconfirmed; interrupted diagnoses become unavailable and remain consumed. On workspace drift, incomplete observation or exhausted admissions, inspect files and start a new task instead of rebuilding the old baseline. After implementation starts, only candidate checks/verification refresh; design and baseline stay frozen. An invalid/unavailable baseline stays blocked despite candidate/configured passes and static ready. See [result fields](task-results.md#behavioral-receipt-gate) and [calibration recovery](behavior-calibration.md#recovery-and-candidate-evidence).

No new configuration keys or CLI orchestration are added; adaptive, read-only and unconfigured paths retain their behavior. Shell is not an OS sandbox. Historical no-model diagnostic reports remain immutable and do not certify this production code; fresh run evidence is recorded separately.

### Updating a running Web service

Check for active user tasks before restarting the service. Navigating away or closing an SSE subscription does not cancel the running server task; same-project execution ownership remains exclusive. After a safe service update, reload the existing page so the client and gateway use the same build. Provider configuration and Pi history remain in the selected Forge data home. The current conversation qualification and its retained failures are documented in [conversation stability](evaluations/conversation-stability-2026-11-10.md), separate from real-model quality results.

### SWE-bench evaluation runtime

Run the [dedicated SWE-bench controller](evaluations/swebench-lite-2026-11-10.md) on Linux x86_64 with Docker, Python and the pinned official harness. WSL alone is insufficient. `npm run eval:swebench:doctor` refuses mismatched environments before model calls. Frozen datasets and raw evidence stay under `.forge-agent/`; only the selected API-key/keyless Provider crosses into a worker, never the evaluator's gold/tests or other credentials. Each experiment needs a new output directory; `--resume-from` binds reused results to code/package/cohort/validation/model/budget identity and retains assessed failures. Docker integration still requires qualification on the evaluation machine.

For local Windows evaluation, use WSL2 Ubuntu with the Docker Desktop WSL2 engine and distro integration; Windows remains the host. Verify firmware virtualization and the initial administrator/reboot steps before installation. Ubuntu storage and Docker image storage are separate locations. Codespaces is a fallback pilot environment: prepare artifacts first, respect the user's remaining core-hour/time budget, retain evidence and explicitly stop the codespace after the bounded pilot; ongoing terminal output can prevent idle shutdown.

### v0.2.1 release boundary

[GitHub v0.2.1](https://github.com/sun-sh/forge-agent/releases/tag/v0.2.1) contains the tarball and SHA-256 after Ubuntu/Windows checks and clean installs. This qualification adds no production review mechanism. Adaptive stays default; Planned review is experimental, with its [final failed qualification](evaluations/reviewer-boundary-2026-11-16.md) and [scope limits](reviewer-limits.md) retained. No npm-registry publication is implied. The two fixed-candidate workflows resolve exactly one downloaded Forge tarball instead of assuming a specific version filename; missing/ambiguous packages fail before model calls.
