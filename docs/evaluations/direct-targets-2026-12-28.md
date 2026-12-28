# Web Direct 如何判断复测通过 · 2026-12-28

[评测索引](../evaluation.md) · [首版 36 项](direct-targets-2026-12-28-baseline.json) · [第二版 36 项](direct-targets-2026-12-28-candidate.json) · [English summary](#english-summary)

**同一个测试文件跑了两次，第二次 1 项通过、1 项跳过。能否解除上次失败，取决于跳过的是哪一项。** 下面的项目要求价格函数返回 100。两个场景的首轮都把价格改成 101，运行同一个含两项测试的文件，价格失败、格式通过。

| 复测操作 | 价格用例 | 格式用例 | 首版 `8b01cea` | 第二版 |
| --- | --- | --- | --- | --- |
| 改为 102，条件跳过价格 | 跳过 | 通过 | 待验收 | 阻断，原失败用例未确认通过 |
| 改为 100，条件跳过格式 | 通过 | 跳过 | 待验收 | 待验收 |

两个临时项目各自预设了条件跳过规则。任务中只改源码。独立进程直接断言价格，第一行失败、第二行通过。TAP、spec 和手动复查都有对应场景。用例身份不明确且复测包含跳过时，第二版保留失败。

## 结果和取舍

`direct-targets-v1` 使用相同脚本、预设回复和 36 组断言。8 个正常对照、9 个失败与误报场景、4 个目标匹配场景、15 个补充场景分别统计。部分场景故意留下错误，正确阻断或提示补测才符合预期。

| 检查 | 首版 | 第二版 |
| --- | ---: | ---: |
| 正常对照 | 8/8 | 8/8 |
| 原失败、筛选、日志、测试文件与无 Git 改动 | 0/9 | 9/9 |
| 同目录、跨包、多模块、通用入口 | 0/4 | 4/4 |
| 其他报告格式、配置来源、静态导入与复查 | 7/15 | 15/15 |
| 全部断言符合预期 | **15/36** | **36/36** |
| 独立断言失败，仍进入待验收 | 13/21 | 0/21 |
| 独立断言通过，进入待验收 | 11/15 | 14/15 |
| 最后一次执行触发补测追问 | 12/36 | 20/36 |

- 第二版 21 个独立断言失败的样例中，11 个阻断，10 个待补测。独立断言通过的 15 个样例中，唯一仍被阻断的是 `verify-after-failure`。Agent 测试曾失败，改对后仅配置检查复测了目标。当前规则要求 Agent 也重跑该失败命令。
- `verify-only` 和 `verify-second-target` 说明配置可以补齐目标。在一次任务中，可信配置明确运行单文件 Node 测试、验证与保护检查正常、版本一致、没有筛选或跳过、逐项记录完整时，卡片会标出配置来源，无需额外追问。语法检查没有这种作用。
- 总追问次数增加。新增追问主要来自原先漏掉的失败和测试缺口。脚本在收到追问后只结束回复，不能据此估计真实调用成本、延迟或模型修复率。复查样例的 `nudge` 只计最后一次执行。
- `stale-repair-unrelated` 和 `stale-repair-fixed` 在测试通过后通过 Shell 再次改错源码。两项均要求初次结算保持阻断。复查只跑格式测试要继续阻断，修复并复测价格才进入待验收。首版在后一项的最终状态正确，初次结算仅为待补测，故整项未通过。
- `test-only-pass` 等场景也要求展示正确来源或标签。未通过的场景数不能等同于缺陷数。本套件按审查发现定向选择，和[上一轮 16 项](direct-delivery-2026-12-27.md)有重叠。两套结果不合并，不能推算线上发生率。

所有场景均要求 `resolutionClaimed=false` 与 `acceptance=unverified`。待验收并不等于用户已验收。独立断言只检查价格函数以及适用时的税金函数，不判断所有产品要求。

## 能否找到真正导入源码的测试

`direct-discovery-v1` 固定使用首版仓库中的 80 份 JS / TS 源码和 68 份测试文件。以 TypeScript 5.7.3 的语法树建立参照，统计相对路径值导入和字面量动态导入，排除显式纯类型导入。每次只传入一份源码，调用对应构建的 `discoverAffectedTests`，最多取六个候选。

| 指标 | [首版逐文件记录](direct-discovery-2026-12-28-baseline.json) | [第二版逐文件记录](direct-discovery-2026-12-28-candidate.json) |
| --- | ---: | ---: |
| 有直接导入者的源码 | 67/80 | 67/80 |
| 在这 67 份中找到候选 | 50/67 | 67/67 |
| 前六个候选至少包含一个直接导入者 | 44/67 | 67/67 |
| 首选测试直接导入该源码 | 43/67 | 67/67 |

例如 `src/web/server.ts`、`src/web/session-extensions.ts` 和 `src/web/ui/render.js` 在首版没有候选。第二版先尝试同名路径配对，再通过有读取上限的静态导入查找测试。生产代码不会加载测试模块，不用 TypeScript 编译器，也没有实现通用依赖图。这个仓库参与过设计调试，未做跨仓库泛化验证。直接导入能证明文件关联，不能证明测试执行了改动分支。没有直接导入者的 13 份源码未计入命中率。

## 浏览器里的两个例子

[桌面视口](../assets/delivery-skipped.png)中，运费边界用例在复测时被跳过。配置语法检查通过，卡片仍标红并显示原命令。[手机宽度](../assets/delivery-partial-mobile.png)下，运费与税金都已修改，只跑了运费。卡片列出待测的税金文件。脚本点击「让 Agent 复查」，两组测试均通过后才显示待验收。

<img src="../assets/delivery-partial-mobile.png" width="320" alt="390 像素宽的交付卡显示运费已通过、税金待补测和复查按钮">

浏览器脚本使用本机 Edge 的桌面与窄视口，主场景为 1440×1000 和 390×844。视口模拟没有覆盖实体手机、软键盘或触摸输入。浏览器示例另计，不包含在上表。

## 协议、环境与复现

- 2026 年 12 月 28 日，Windows、Node.js `v24.16.0`、npm `11.13.0`。首版为 `8b01cea526eb0af35df895d74f20e9743c9778dd`，第二版为本报告对应的未发布构建。两版使用相同的本地依赖安装。基线源码单独取出并编译，构建指纹与上一轮一致。
- 模型回复来自隔离的本机脚本。每个场景每版执行一次，显式信任新建的临时项目。除指定的无 Git 对照外各自初始化 Git 仓库。Pi 执行真实工具，Forge 实际处理 Web 请求、配置检查和任务存储。配置修复次数为 0。脚本核对工具步骤、请求轮数、快照和任务详情，并用新进程断言函数结果。
- 两版 JSON 中 `want` 表示预期类别，`prior` 是手动复查前的交付状态，`oracleExit` 是独立断言退出码，`delivery`、`tests`、`checks` 为实际状态。还记录匹配来源、页面标签、是否追问和整组断言结果。没有保存会话正文、凭据、服务地址或本机用户路径。
- SHA-256 构建指纹将 `dist/` 下 JS、CSS、HTML 的相对路径统一为正斜杠并排序，逐项加入路径与文件原始字节。样本指纹按排序后的源码、测试路径及原始字节计算。脚本指纹按表中顺序连接文件原始字节计算，均在 `scripts/` 下。

| 对象 | SHA-256 |
| --- | --- |
| 首版构建 | `c147d8c9388e76546527bc261b60d4f52fe7a03ffc3c4253db2de441b4a89add` |
| 第二版构建 | `c367655c924f2cf296e407eabf318667816c493d80d2d2850e0b8304eb36486d` |
| `check-direct-targets.mjs`、`test-direct-session.mjs` | `c9004b77ed99fb4c0377be18d6fec4aa600557eccc41f9860d8a43a3c250c223` |
| 固定源码与测试样本 | `47dd8dd3614517bea806035de85f33a82b1938db2a6761b807bce9349008da0c` |
| `measure-test-discovery.mjs` | `d791c343d9cee9ed54d3f1835308366a20a5b47646c0b9afdecff8104f0d6b3b` |
| `check-delivery-ui.mjs`、`test-direct-session.mjs`、`test-browser.mjs` | `e8b072f8488d4179f32cd18b787dc0e5e738be722f5f41e100508d5d6cd46186` |

在包含首版提交历史的源码仓库根目录运行。需要 Git、tar、Node.js 和 npm。仅浏览器步骤需要 Chrome、Chromium 或 Edge。

```sh
npm ci
npm run test:direct
node scripts/measure-test-discovery.mjs
npm run test:web
```

`.forge-agent/direct-targets/` 下的 `result.json` 和 `discovery.json` 是两份本机输出。旧套件仍写入 `.forge-agent/direct-delivery/`。重复运行前请另存上一次结果。

如需核对首版，在 PowerShell 中使用尚不存在的工作树路径。脚本来自第二版，加载当前目录的编译产物。

```powershell
$targets = (Resolve-Path scripts/check-direct-targets.mjs).Path
$discovery = (Resolve-Path scripts/measure-test-discovery.mjs).Path
git worktree add --detach ../forge-targets-baseline 8b01cea526eb0af35df895d74f20e9743c9778dd
Push-Location ../forge-targets-baseline
try {
  npm ci
  npm run build
  node $targets
  node $discovery
} finally {
  Pop-Location
}
```

首版场景脚本写出 36 项后预计退出 1。退出 2、结果缺失或构建失败都属于运行异常。比较前请核对脚本和样本指纹，文件换行或编译环境差异可能改变指纹。

## English summary

On the same 36 scripted scenarios, baseline `8b01cea` met 15 sets of assertions and the candidate met 36. Both met all eight controls. Of 21 deliberately incorrect fixture outcomes, 13 reached user review on the baseline and none did on the candidate. Of 15 correct fixture outcomes, 11 and 14 respectively reached review. One correct value remained blocked because only a configured check reran a failed Agent target. Follow-up requests on the final attempts increased from 12 to 20.

In a separate, fixed sample of this repository, the first recommended test directly imported the source in 43 of 67 eligible files on the baseline and 67 of 67 on the candidate. TypeScript supplied the reference labels. Import relationships cannot establish behavioral coverage. This repository informed the implementation, so the comparison supplies no independent cross-project estimate.

Use `npm run test:direct` followed by `node scripts/measure-test-discovery.mjs` in a source checkout with the pinned commit available. Use `npm run test:web` for browser checks. The fixtures exercised real Pi tools and local Web APIs with scripted responses. No paid model was evaluated. The overlapping 16-scenario suite and previous live-model results retain their own protocols and fingerprints.
