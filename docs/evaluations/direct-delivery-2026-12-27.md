# Web Direct 交付回归 · 2026-12-27

[评测索引](../evaluation.md) · [基线原始结果](direct-delivery-2026-12-27-baseline.json) · [开发版原始结果](direct-delivery-2026-12-27-candidate.json) · [English summary](#english-summary)

**最值得看的是 `syntax_check`。** 修改后的价格测试失败，随后 `npm test` 只运行金额格式测试并通过，项目配置的语法检查也通过。基线将测试标为通过，进入待验收。开发版保留价格测试的失败，显示语法检查通过，同时阻断交付。

## 怎样读结果

使用同一套 `direct-delivery-v2` 断言，开发版符合 **16/16**，基线 `bf09631` 符合 **3/16**。这些场景专门覆盖本次改动。有些场景故意把代码改错，正确阻断才算符合预期。

- **10 项行为或提示有差异。** 其中 `no_tests` 和 `all_skipped` 原本就识别了测试缺口，新版将缺口写入交付状态。`configured_target` 的配置检查在两版中都失败并阻断了交付，旧版的 Direct 测试状态却显示通过。
- **3 项只缺字段。** `fixed_target`、`fixed_syntax_check` 和 `repair_and_rerun` 的基线交付判断已符合预期，但没有新增的 `matchedTests`。原始结果把它们标为 `missing target`。
- **3 项全部相同。** 两个未解除失败的场景继续阻断，没有候选测试的新项目可以结束。

结果衡量的是这些预设操作下的软件行为。没有统计独立缺陷数，也没有重新评测模型的修复能力。真实模型结果保留在[12 月 24 日的历史对照](direct-vs-bare-pi-2026-12-24.md)。

## 逐项对照

“目标”指 `price.test.cjs`，要求 `price.cjs` 返回 100。初始值是 99，默认修改为 101。“格式”指独立的 `format.test.cjs`，本例 `npm test` 只跑这个文件。语法检查执行 `node --check price.cjs`。

每格按“Direct 测试观察 / 交付状态”排列。出现“追问”表示宿主额外请求了一次测试证据。“无配置”表示没有配置项目验证且需求未验收。“待补测”对应 `needs_test_evidence`，流程可结束，仍需补充当前版本的测试证据。“待验收”仍由用户验收。所有场景均检查 `resolutionClaimed=false` 和 `acceptance=unverified`。

| 场景 | 操作顺序 | 基线 | 开发版 | 基线差异 |
| --- | --- | --- | --- | --- |
| `target_then_npm` | 目标失败 → npm test 通过 | 通过 / 无配置 | 失败 / 阻断 / 追问 | 行为或提示 |
| `npm_then_target` | npm test 通过 → 目标失败 | 失败 / 阻断 / 追问 | 失败 / 阻断 / 追问 | 相同 |
| `target_then_format` | 目标失败 → 格式通过 | 失败 / 阻断 / 追问 | 失败 / 阻断 / 追问 | 相同 |
| `format_only` | 只跑格式 | 通过 / 无配置 | 未匹配 / 待补测 / 追问 | 行为或提示 |
| `no_tests` | 有候选，未测试 | 缺记录 / 无配置 / 追问 | 缺记录 / 待补测 / 追问 | 行为或提示 |
| `all_skipped` | 所有用例都跳过 | 零项 / 无配置 / 追问 | 零项 / 待补测 / 追问 | 行为或提示 |
| `syntax_check` | 目标失败 → npm test 通过，另验语法 | 通过 / 待验收 | 失败 / 阻断 / 追问 | 行为或提示 |
| `configured_target` | 目标失败 → npm test 通过，配置检查也跑目标 | 通过 / 阻断 | 失败 / 阻断 / 追问 | 行为或提示 |
| `fixed_target` | 改对后跑目标 | 通过 / 无配置 | 通过 / 无配置 | 仅缺字段 |
| `fixed_syntax_check` | 改对后跑目标，另验语法 | 通过 / 待验收 | 通过 / 待验收 | 仅缺字段 |
| `package_only` | 只跑 npm test，另验语法 | 通过 / 待验收 | 未匹配 / 待补测 / 追问 | 行为或提示 |
| `repair_and_rerun` | 目标失败 → 修复 → 原目标复测通过 | 通过 / 无配置 | 通过 / 无配置 | 仅缺字段 |
| `stale_then_format` | 目标通过 → Shell 改错代码 → 格式通过 | 通过 / 无配置 | 未匹配，旧结果过期 / 待补测 / 追问 | 行为或提示 |
| `greenfield` | 新项目，未发现候选 | 无候选 / 无配置 | 无候选 / 无配置 | 相同 |
| `baseline_then_shell` | 原代码失败 → Shell 修改 → 格式通过 | 失败 / 阻断 / 追问 | 未匹配 / 待补测 / 追问 | 行为或提示 |
| `shell_then_write` | Shell 修改 → 目标失败 → 写入正确值 → 格式通过 | 通过 / 无配置 | 失败 / 阻断 / 追问 | 行为或提示 |

最后两行说明为什么必须知道修改发生的时间。原代码上复现的失败不能直接归到之后的改动。Shell 已修改代码之后出现的失败，也不能因再次写入文件就视作解决。即使写入了正确值，仍需要重跑目标测试。

## 协议与指纹

- 在 Windows（`win32`）、Node.js `v24.16.0`、npm `11.13.0` 上运行。每个版本每个场景执行一次，使用独立临时 Git 项目和会话。两版都从本项目的锁文件安装依赖。
- [会话脚本](../../scripts/test-direct-session.mjs)隔离 Pi 数据目录，显式信任刚创建的临时项目。本机 HTTP 服务按顺序返回预设工具请求和回复。Pi 执行真实写入和 Shell 命令，Forge 运行 Web 网关及配置检查。配置验证的 `verifyRetries` 设为 0，单次 Direct 追问独立计数。
- [场景脚本](../../scripts/check-direct-delivery.mjs)核对最终文件、候选测试、会话快照与任务详情、调用次数、失败命令、目标匹配和过期标志。两份 JSON 的 `want` 是相同预期，`actual` 是实际观察，`errors` 列出不匹配项。
- 基线提交为 `bf096317d84cd92911c916a9e78a485b3f5cbaed`。开发版是未发布工作树，按构建产物识别。`code` 将 `dist/` 下以 `.js`、`.css` 或 `.html` 结尾的相对路径统一为正斜杠并排序，依次把每个路径和文件原始字节送入同一个 SHA-256 计算。`harness` 依次读取场景脚本和会话脚本的原始字节。浏览器脚本和依赖目录不在这两个指纹内。

| 对象 | SHA-256 |
| --- | --- |
| 基线构建 | `e5a478368d5fd4ceef77ada38704b5e94a6684b73d801c11041563f81e2fc733` |
| 开发版构建 | `c147d8c9388e76546527bc261b60d4f52fe7a03ffc3c4253db2de441b4a89add` |
| 共用场景与会话脚本 | `54eaa1eb74c7a080b1bca0a6ef64b8f23e24385b9b27ac27969e7e4a5baa6445` |

## 本机复现

从包含此报告和脚本的源码仓库根目录运行。需要 Git、Node.js 22.19.0 以上和 npm。安装依赖可能访问包仓库，执行场景无需模型凭据。

```sh
npm ci
npm run test:direct
```

当前构建的结果保存在 `.forge-agent/direct-delivery/result.json`。如需核对基线，可在同一终端使用下面的 PowerShell 命令创建独立工作树。请使用尚不存在的目标目录，在基线目录运行开发版脚本的绝对路径。两版共用场景代码，加载各自当前目录下的 `dist/`。

```powershell
$scenario = (Resolve-Path scripts/check-direct-delivery.mjs).Path
git worktree add --detach ../forge-direct-baseline bf096317d84cd92911c916a9e78a485b3f5cbaed
Push-Location ../forge-direct-baseline
try {
  npm ci
  npm run build
  node $scenario
} finally {
  Pop-Location
}
```

基线会在写出所有场景的结果后因未满足全套新断言而退出 1。请检查基线目录的 JSON，确认 16 条结果齐全、脚本指纹相同。构建失败、超时或缺少结果均不能按预期差异计入。不同环境的换行或编译输出可能改变指纹。

## 浏览器示例

安装 Edge、Chrome 或 Chromium 后运行 `npm run test:web`。浏览器不在默认路径时可用 `FORGE_AGENT_TEST_BROWSER` 指定可执行文件。[浏览器脚本](../../scripts/check-delivery-ui.mjs)使用另一组临时项目，单独验证操作体验，不计入上述 16 项。

- [正确修改](../assets/workspace.png)将 `total > FREE_SHIPPING` 改为 `total >= FREE_SHIPPING`。实际运行的三个测试分别验证 98 元收取 8 元运费，99 元与 100 元免运费。
- [失败现场](../assets/delivery-blocked.png)故意把阈值多加 1。金额格式与语法检查通过，运费测试仍失败。点击「让 Agent 复查」后只跑格式测试仍受阻，修复并复测运费才进入待验收。
- 在 Edge 的 1440×1000、[390×844](../assets/delivery-mobile.png) 和 360×640 视口下检查布局。脚本还核对文件内容、Git 差异、执行记录、补测入口、无验证配置时的结果失效，以及归档后的复查限制。截图在 `.forge-agent/web-audit/`。

## 观察范围

候选文件来自有限的目录和命名匹配。命令匹配保留大小写与筛选条件，只处理可识别的参数，无法可靠展开包脚本与复合命令。汇总通过也不能证明每个用例都跑过。Git 观察需要可用的仓库基线，不能分辨所有并发编辑的来源。详见[测试状态与限制](../task-results.md#中文)。

## English summary

The unreleased build satisfied all 16 sets of assertions under `direct-delivery-v2`. Baseline `bf09631` satisfied three. In three more it lacked only the new `matchedTests` metadata. The other ten differed in behavior or guidance, including both incorrect passes and a failure incorrectly attributed to a later edit.

A loopback fixture supplied model responses. Pi ran real tools in temporary Git repositories, and Forge collected results through the Web API. Use `npm ci` and `npm run test:direct` from the source checkout, then inspect `.forge-agent/direct-delivery/result.json`. Use `npm run test:web` for the separate shipping example. The comparison measures host behavior on selected cases. It provides no new model-quality score.
