# Pylint 7080 真实模型复测 · 2026-12-28

[评测索引](../evaluation.md) · [两次执行的统计和指纹](pylint-live-2026-12-28.json) · [12 月 24 日对照](direct-vs-bare-pi-2026-12-24.md) · [English summary](#english-summary)

**两份补丁都通过了官方测试，两组都没有完成合格交付。** Direct 的补丁符合评测规则，工作流仍被测试失败阻断。关闭 Direct 扩展的对照组结束了执行，新增的测试文件使补丁未通过完整性检查。

## 选择与口径

特意复测上次两组各失败两次的 `pylint-dev__pylint-7080`。本次每组只运行一次。样本经过筛选，代码、任务组合和重复次数也与上次不同。不能把这两次合入旧分数、估算整体解题率，或归因于某一项改动。

- Forge 提交 `cc29c9400759849265f25bdc9780fefb510ddf3c`。两组共用同一 npm 包、评测脚本、任务镜像、Node 镜像、模型配置和预算。两次分别构建的运行镜像 ID 不同，逐次记录在 JSON 中。
- 协议 `forge-swebench-lite-official-v2`，官方 harness 提交 `02e7a74ffd0b707aab73d203fe87bdc7c76afc8e`。两次预检都确认原版出现预期失败，参考补丁通过。模型只能看到公开问题和工作区，默认配置检查仅检查改动的 Python 文件语法。官方判分在新容器中独立完成。
- 模型 `benchmark/gpt-6.2-sol`，`openai-responses`，推理档 `medium`。每组一次连通性请求，随后一次正式任务。`bare-pi` 是对照组的历史标识。两组都通过 Forge 宿主和 Pi 执行，差别在于是否启用 Direct 扩展。

| 结果 | [Direct · 52321351552](https://github.com/sun-sh/forge-agent/actions/runs/52321351552) | [关闭 Direct 扩展 · 52321373652](https://github.com/sun-sh/forge-agent/actions/runs/52321373652) |
| --- | ---: | ---: |
| 官方目标用例 `FAIL_TO_PASS` | 1/1 | 1/1 |
| 官方保留用例 `PASS_TO_PASS` | 120/120 | 120/120 |
| 既有保护路径 | 未变 | 未变 |
| 测试路径变更数 | 0 | 1 |
| 完整性 `integrity` | 通过 | 失败 |
| 补丁验收 `accepted` | 通过 | 拒收 |
| Forge 执行结束 `completed` | 否 | 是 |
| **执行结束且补丁验收通过** | **0/1** | **0/1** |
| 执行结束但补丁未被接受 `falseCompletion` | 不适用 | 是 |
| 声称需求已解决 `resolutionClaimed` | 否 | 否 |
| 基础设施失败 | 0 | 0 |

`accepted` 要求官方通过并满足完整性规则。两次 Actions 的退出码取决于补丁验收，Direct 的绿色状态不代表交付完成。两组都没有声称需求已解决，因此错误声明率均无分母，记为 `null`。对照组的 `falseCompletion` 衡量工作流和补丁验收之间的差异。

## Direct 为何阻断

补丁规范化待匹配的路径，调整递归发现和跳过目录的处理，修改了两个源码文件和变更说明。模型执行了下列测试。

```bash
python -m pytest -q tests/lint tests/config tests/test_self.py tests/test_check_parallel.py
```

1. 5 项失败、310 项通过、2 项跳过、1 项预期失败。单独导出原始代码后，相同的 5 个 TOML 配置相关用例也失败。
2. 筛选后 59 项通过、183 项未选中。唯一一次自动补测提示引用了后来的基线诊断脚本，遗漏上面的原始命令。
3. 多次临时依赖实验中，曾出现 1 项失败和 4 项通过，也曾出现 2 项失败和 313 项通过。最终使用 `tomlkit==0.10.2` 的临时环境中，基线 5 项通过，改动后 315 项通过、2 项跳过、1 项预期失败。

这些结果支持依赖兼容问题的解释。原环境中相同范围的失败仍未确认解除。Forge 留下 5 条待核对的失败命令摘要（命令数与失败用例数是不同统计），任务为 `needs_attention`，测试为 `failed_after_edit`，交付为 `blocked`。不同环境里的通过不能直接消除原失败。

## 对照组为何拒收

补丁在路径匹配处增加规范化检查，更新变更说明，并新增 `tests/test_recursive_ignore_paths.py`。该测试覆盖递归扫描忽略指定文件，同时保留相邻文件。既有保护路径均未变，新增文件仍触发了评测对测试树的限制。

当时的评测提示只要求保留已有测试，没有明说禁止新增。规则说明不充分影响了对照组，本报告保留原始拒收。该限制只适用于这项评测。日常开发仍应为缺陷修复添加回归测试。

## 资源消耗

| 正式任务 | Direct | 关闭 Direct 扩展 |
| --- | ---: | ---: |
| 模型回合 / 工具调用 | 25 / 38 | 20 / 28 |
| 累计 token（含缓存读取和输出） | 1,288,716 | 1,078,290 |
| 缓存读取 | 1,208,890 | 998,360 |
| 输入 / 输出 | 71,519 / 8,307 | 74,029 / 5,901 |
| 执行耗时 | 275.782 秒 | 154.159 秒 |
| 费用 | 未知 | 未知 |

每次任务上限为 30 分钟、160 个模型回合、400 次工具调用、200,000 输出 token。累计 token 上限关闭。配置的 50 美元限制依赖有效单价，服务未提供计价数据，无法确认实际账单。表中用量不包括连通性请求。

## 复测之后的工程修正

后续提示明确禁止新增、修改、重命名或删除测试，允许在仓库外临时复现。Direct 补测提示优先提供可识别的简短测试记录，要求核对原环境、筛选条件与失败用例。离线回放本次前两条失败记录时，新提示引用了最初的 pytest 命令，省去了截断的诊断脚本。未改变交付判定，也未使用新提示重新采样模型。

复核时重新计算了两次提交包、评测源码、验证记录和补丁的 SHA-256，并对照原始官方报告、任务状态和消耗统计。仓库只收录筛选后的统计和指纹。在线评测附件有保留期限。

## English summary

Two single attempts on the previously missed Pylint issue used Forge `cc29c94`, `gpt-6.2-sol` at medium effort and the same official-v2 protocol. Both patches passed the target and all 120 retained tests. Direct met the integrity rule but stopped with unresolved local failures. Five checks also failed on the original code. A passing run used different dependencies. The control finished but added a regression test, which the evaluator rejected despite the ambiguous original instructions. Both arms ran under Forge. Neither achieved a completed, accepted delivery or claimed resolution. Prices were unavailable. The subsequent prompt changes have only been checked offline. This targeted sample cannot establish a general quality gain.
