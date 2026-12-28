# Task execution and acceptance results

[简体中文](#中文) · [English](#english)

## 中文

Forge 分开报告执行状态、配置检查和需求验收。Direct 和 Planned 完成代码修改后通常返回 `implemented_unverified`。Web Direct 交付卡显示“执行结束 · 需求未验收”，另行列出相关测试和配置检查。尚有测试失败时显示“交付受阻”。配置命令通过或模型审阅通过都不能证明全部业务需求已满足。

### API 与兼容

会话 snapshot、`pforge_task` SSE 事件、任务列表和任务详情共同提供派生的 `task.result`：

```json
{
  "version": 1,
  "status": "implemented_unverified",
  "execution": "finished",
  "acceptance": "unverified",
  "deliveryState": "ready_for_user_acceptance",
  "resolutionClaimed": false,
  "checks": "passed",
  "modelReview": "passed"
}
```

- `status`：`in_progress`、`implemented_unverified`、`finished_unverified`、`not_applicable` 或 `blocked`。未观察到文件修改的自适应对话使用 `finished_unverified`；只读问答及纯检查使用 `not_applicable`，不会假称已实现代码。
- `checks`：`passed`、`not_configured`、`not_run`、`running`、`failed` 或 `unconfirmed`，继续要求当前工作区/规则证据与保护路径。
- `modelReview`：`passed`、`not_applicable`、`not_run`、`unconfirmed`、`changes_requested`、`insufficient_evidence` 或 `budget_exhausted`。模型审阅是证据，不是外部行为验收。 该枚举和整个 `task.result` 由 `taskResultSchema` 在运行时用 Zod 严格校验；新增值必须同时更新 schema、消费方和回归测试，不能静默落入 fallback。 Planned-no-review 将其明确设置为 `not_applicable`，因此 UI 不会把“未启用审阅”渲染为审阅通过或绿色完成。
- 当前宿主不签发“需求已验收”证明，`resolutionClaimed` 为 `false`。不能由模型文字、HTTP 提交、命令名字如 `pytest`/`test`，或旧记录中的成功标记改成 `true`。这不是对模型正文里任意措辞的自动判定；身份提示也要求模型区分实现和验收，但不能保证所有模型文字遵守。

旧的 `task.status=completed`、`session.outcome=completed`、`phase=complete` 和队列 `status=completed` 保留为**调度/执行生命周期兼容字段**，仅表示该执行通过既有宿主门禁并结束，不能被接入方理解为 `resolved`。接入方应读取 `task.result` 判断交付声明，而不是把旧布尔值重命名为正确性。队列界面显示“队列执行结束”，会话、交付卡及任务中心使用未验收结果。

`result` 从当前任务与证据计算，不作为第二套状态存储；历史恢复、证据过期、保护失败和收尾异常都重新派生。旧 Pi 日志、任务 ID、重试额度、队列和继续行为不迁移，不因为“需求未验收”自动重新运行、卡住输入或制造额外 reviewer 调用。现有验证失败、保护变化、Planned 审阅阻断和持久化失败仍阻止正常结束。

### Web Direct 的测试与交付

优先读取派生的 `result.deliveryState`。进行中为 `in_progress`，阻断为 `blocked`，只读任务为 `not_applicable`。其余 Direct 任务中，测试证据不足优先显示 `needs_test_evidence`；没有配置验证时为 `unconfigured_unverified`；其余可交给用户检查的结果为 `ready_for_user_acceptance`。后三者都不代表验收通过。`needs_test_evidence` 可以与 `task.status=completed` 及 `result.checks=passed` 同时出现。

`result.directTestEvidence` 对应 `task.directEvidence.status`，描述本次执行时的测试观察。CLI、只读工作流和不产生此记录的旧任务可以省略该字段。

| 状态 | 含义 |
| --- | --- |
| `no_code_edits` | 没有观察到本任务修改源码或测试，也没有待确认归属的失败 |
| `passed_after_edit` | 每个有明确关联的改动至少有一个匹配的通过文件，或没有候选时观察到通过摘要 |
| `failed_after_edit` | 仍有修改后的失败命令未成功复测，阻断交付 |
| `failure_unattributed` | 观察到测试失败但来源不明，保留失败记录并要求补测 |
| `partial_after_edit` | 已有部分明确目标通过，仍有改动未确认或改动列表被截断 |
| `unmatched_after_edit` | 有通过记录，但未能把通过结果归到任何候选文件 |
| `zero_tests_after_edit` | 未得到有效通过，且看到零测试或全跳过摘要 |
| `missing_after_edit` | 发现候选，但未得到可用的测试结果，包括无法识别的输出 |
| `untested_no_affected` | 没有可用的通过结果，也没有发现候选，不单因此追问或阻断 |

每条 `task.directEvidence` 保持版本 1，旧会话可以缺少新增字段。

| 字段 | 读取方式 |
| --- | --- |
| `editedCodeFiles`、`editedTestFiles` | 各最多 50 个观察到的文件。只编辑测试文件也会记录 |
| `testTargets` | 最多 12 组 `{source, test, relation}`，优先未测目标。每组只显示一个代表文件 |
| `affectedTests`、`matchedTests`、`configuredTests` | 最多 12 个可见候选。后两项分别列出其中有 Agent 工具通过记录和有可信配置通过记录的文件，可重叠 |
| `discoveryIncomplete` | 搜索、改动清单或显示数量受限，不能据此声称已找全所有测试 |
| `failedCasesUnconfirmed` | 同一命令复测后仍无法确认原失败用例通过，例如被跳过、明细不全或没有命中 |
| `unresolvedFailedCommands`、`lastFailedCommand` | 最多 12 条未解除的失败命令摘要及最近一条。疑似敏感命令被替换，原始记录仍按会话权限管理 |

`relation` 的取值包括直接编辑的测试 `edited`、对应目录下的同名配对 `paired`、部分 JS / TS 测试中的相对静态导入 `imported` 和仅凭目录或名称推荐的 `suggested`。前三类按改动文件分别确认，只需要一个对应测试通过。最后一类不能独立确认目标，也不要求跑完每个备选。命令计数只统计本轮最后一次显式编辑后的工具调用次数，配置结果和用例数另计。

匹配依赖 Pi 内置 Shell 的调用参数和可识别摘要，支持常见的 Node、Vitest、Jest、pytest 文件参数及 unittest 和 Django 模块标签。复测保留大小写、筛选条件和未知选项，只规范化有限的字面路径、引号与展示选项。不会展开包脚本、复合命令和通配符。多文件命令有跳过时不能仅凭汇总判断哪些文件通过。

Node TAP 和 spec 在明细完整、单文件、用例名唯一且非嵌套时可以比对原失败用例。可识别的原失败用例必须在复测中通过。不能确认身份且复测含跳过时仍保留失败。筛选落空而只收到文件级通过时计零项，单独的文件加载不能确认用例。非零退出和工具错误仍算失败。截断或压缩的输出不能确认通过。

只有可信项目的完整验证通过、保护检查正常、工作区摘要相同且命令明确为未筛选的单文件 `node --test`，才考虑用配置结果补齐目标。还需可用的完整逐项通过记录且没有跳过。仅安排检查可以避免重复追问，不能作为通过证据。配置检查不会解除工具失败。

Web 会用工作区摘要逐条核对本轮通过的测试。`workspaceDigest` 记录所依据的版本，即使没有配置 `verify` 也会在项目证据刷新时核对。`staleAfterPass` 或 `unconfirmedAfterPass` 表示旧结果过期或无法确认。原始状态与匹配文件可能保留，消费方应一起读取标志和 `deliveryState`。历史记录缺字段时不反推匹配范围。文件观察有数量、时间和大小上限，详见[架构说明](architecture-deep-dive.md)。

可信项目中，Direct 每次执行最多触发一次测试补充提示，受当前预算约束。它与配置验证的 `verifyRetries` 和 Planned 审阅补证分别计数。提示后仍失败会阻断交付，缺失、零测试、未匹配、过期或无法确认的结果会留下证据缺口。用户可在当前活动会话显式调用 `POST /api/tasks/:id/recheck`，包括有此缺口但配置检查已通过的任务。它启动新的模型执行，可能修改文件、产生费用。仅沿同一分支相邻的 `resumeOf` 记录保留待复测失败，历史通过结果不会自动算作本轮通过。独立新任务重新开始。

若失败后又有测试通过，交付卡仍提示核对原失败。多条失败记录按保留的摘要计数，达到上限时显示“至少 12 条”。补测提示优先引用保留记录中最早能识别的简短独立测试命令。敏感、复合或可能截断的记录不能直接作为复测建议。需核对原工作区、依赖和筛选条件。无关的基线失败应单独说明，临时环境里的通过不会自动解除原失败。提示不能证明两次运行环境相同。

### 审阅补证与恢复

`reviewStop` 的 `missing_execution` / `run_required_tests` 仅表示审阅明确标注了缺少必需测试或检查执行，`issueCount=0`；界面要求运行原始任务所需检查并保留实际输出。宿主通过可选 `review.evidenceIssues` 保存归一化时的种类与原文，恢复后仍可区分补执行与修代码。混合具体缺陷继续使用 `code_defects` / `fix_code`；无类型旧记录不根据措辞补造种类。此处只细分停止原因和恢复动作，不改变 `result.status`、`modelReview`、`acceptance` 或 `resolutionClaimed` 的定义，也不添加调用或预算。

规划任务可带有 `reviewEvidenceRepairs: 0 | 1`，记录唯一一次自动补证是否已经使用；旧任务缺少该字段时按 0 处理。它消耗共享的 `repairs` / `verifyRetries`，继续与恢复保留次数。只有完整唯一的验收 ID、无具体 issues、无 `unmet` 且存在 `unconfirmed` 时可触发；补证在父 Pi 会话中进行，再重新验证和独立审阅。仍缺证据时 `result.status` 保持 `blocked`，不会由补证次数直接升级为审阅通过或需求验收。

### 评测不能靠换名字变好

SWE-bench 的新记录额外保存 `executionFinished`、`resultStatus`、`acceptanceStatus` 和 `resolutionClaimed`。原 `completed` 与 `falseCompletion` 为兼容仍保留，后者继续表示“宿主门禁已结束，但外部验收不接受的结果”，不会被 UI 标签改变：

- `resolved`/`accepted`：外部判题及完整性结果，保持原定义。
- `unresolvedFinishes`：宿主正常结束但官方未解决的次数；降低声明强度不会减少这个数。
- `resolutionClaims` / `assessedResolutionClaims`：显式声明已解决的数量/已获官方判题的声明数量。
- `falseResolutionClaimRate`：错误声明数除以已判题声明数；没有声明时为 `null`（不适用），不能写成“0% 错误，所以更可靠”。
- 旧记录缺少声明字段时保持未知，不追填 `false`，也不覆盖已经发布的原始测量。

`9/15` 通过与 `6/15` 未解决仍是同一事实。修改结果语义的收益是减少误导，不是提高编码质量。工程回归通过 fixture 与 API 验证语义；它不构成新的真实模型质量成绩。

以后若接入需求级行为验收，需要显式的验收条件、执行证据、工作区/测试版本绑定与覆盖/失败约束；当前不把任意测试命令、模型判断或关键词当作这个契约，也没有添加新配置键或暗中读取 SWE-bench 隐藏测试。

## English

Planned tasks may persist `reviewEvidenceRepairs: 0 | 1`; an absent legacy field means zero. One automatic evidence follow-up consumes the shared repair allowance and survives continuation/restart. It requires exact unique acceptance IDs, no issues or unmet items, and at least one unconfirmed item. The parent Pi session gathers focused evidence, then the host verifies again and creates a fresh independent reviewer. A remaining gap stays blocked; this counter never certifies behavioral acceptance.

Forge separates workflow settlement from requirement acceptance. Generic configured commands and an independent model review do not carry a host-verifiable contract covering every requested behavior. Both workflows therefore expose implemented-but-unverified delivery rather than certifying resolution. Configured-command and model-review evidence remain separate.

Session snapshots, task SSE events, task lists and details derive a versioned `task.result` with `status`, `execution`, `acceptance`, `deliveryState`, `checks`, `modelReview` and `resolutionClaimed`. A code change normally ends as `implemented_unverified`, with `execution=finished`, `acceptance=unverified` and `resolutionClaimed=false`. Read-only answers/checks are not labeled implementation. Running, blocked, stale, protection and finalization cases remain distinct. Derived fields are recomputed rather than persisted as another source of truth.

The existing `task.status=completed`, `session.outcome=completed`, `phase=complete` and completed queue jobs are legacy **execution/scheduler** fields, not `resolved`. Consumers must use `task.result` for product delivery claims. No existing history, retry allowance, queue scheduling or continuation is migrated. Unverified acceptance alone neither restarts work nor adds model calls; existing verification/protection/review gates remain in force.

The host currently makes no complete behavioral acceptance attestation. Neither model text, HTTP fields, a command named “test,” nor a saved model-ready verdict can upgrade that claim. The identity prompt requests the same distinction in generated answers, but the structured host field is not a guarantee that arbitrary model wording obeys it.

SWE-bench retains official resolution, integrity and workflow-finished quality metrics. The old `completed` and `falseCompletion` fields preserve their definitions and comparability; new records additionally separate finished execution from resolution claims. `unresolvedFinishes` continues counting finished-but-unresolved patches. Explicit claim errors are measured over assessed claims, with a **null rate when there are no claims**, rather than marketing abstention as 0% errors. Old measurements remain immutable and missing historical claim fields stay unknown.

A 9/15 resolution result with six unsuccessful patches remains 9/15 after changing labels. This change improves honesty of reporting, not measured coding quality. Deterministic regression/API tests are not a new real-model benchmark. A future behavioral-attestation contract would need explicit requirement coverage and workspace/test/evidence identities; no such contract is inferred from command keywords or generic model review here.

See [review outcomes / 审阅结果](review-outcomes.md) for structured stop reasons, recovery actions, legacy records, budget opt-in and missed-defect evidence boundaries.

The stop/action surface additionally distinguishes explicitly typed `missing_execution` / `run_required_tests` with `issueCount=0`. Optional host-owned `review.evidenceIssues` retains normalized finding kinds/text across persistence and restore; mixed concrete defects remain `code_defects` / `fix_code`. No kind is inferred from historical prose. This is recovery guidance only: task-result/resolution definitions, model calls and budgets are unchanged.

### Direct test evidence in the Web client

Read `result.deliveryState` before interpreting any run-time receipt. `in_progress`, `blocked` and `not_applicable` take precedence. A Direct test gap yields `needs_test_evidence` even if `task.status=completed` and `result.checks=passed`. Otherwise an unconfigured task yields `unconfigured_unverified` and a reviewable change can yield `ready_for_user_acceptance`. None of these states grants acceptance.

The optional `result.directTestEvidence` mirrors `task.directEvidence.status`. It describes what the host observed at execution time.

| Status | Meaning |
| --- | --- |
| `no_code_edits` | No source or test edits observed and no unresolved failure of uncertain origin |
| `passed_after_edit` | Every explicitly linked change has a matching passing file, or a pass was observed with no candidates |
| `failed_after_edit` | An unresolved post-edit failure blocks delivery |
| `failure_unattributed` | A failed test with uncertain change attribution remains visible and needs follow-up |
| `partial_after_edit` | Some targets passed but other changes remain unconfirmed or the edit list was truncated |
| `unmatched_after_edit` | A command passed but no passing result can be attributed to a candidate |
| `zero_tests_after_edit` | No usable pass and a zero-test or all-skipped summary |
| `missing_after_edit` | Candidates exist without usable test results, including unrecognized output |
| `untested_no_affected` | No candidates or usable passes. This alone triggers no follow-up or block |

The `task.directEvidence` version remains 1. Older sessions can omit the new fields.

| Field | Meaning |
| --- | --- |
| `editedCodeFiles`, `editedTestFiles` | Up to 50 observed paths each. Test-only edits are tracked |
| `testTargets` | Up to 12 groups of `{source, test, relation}` with one representative per group and missing targets first |
| `affectedTests`, `matchedTests`, `configuredTests` | Up to 12 displayed candidates, with separate, possibly overlapping subsets for Agent tool passes and trusted configured checks |
| `discoveryIncomplete` | Search, edits or displayed results were limited. More targets may exist |
| `failedCasesUnconfirmed` | A rerun did not establish that earlier failed cases passed, for example because of a skip or missing detail |
| `unresolvedFailedCommands`, `lastFailedCommand` | Up to 12 outstanding command summaries and the most recent one. Suspected sensitive commands are redacted. Original records retain session permissions |

The `relation` is `edited` for an edited test, `paired` for corresponding filenames, `imported` for supported relative static imports from JS and TS tests, or `suggested` for weaker path or name matches. Each change in the first three groups requires one passing target. Suggestions alone cannot confirm a target. Alternatives are optional. Counters cover tool commands after the latest explicit edit in this attempt. They exclude configured checks and do not count individual cases.

Matching uses built-in shell arguments and recognizable summaries for common Node, Vitest, Jest and pytest file arguments as well as unittest and Django labels. Identity preserves case, filters and unknown options while normalizing limited literal paths, quotes and presentation flags. Package scripts, compound commands and globs remain opaque. A multi-file summary with skips cannot establish which file passed.

Node TAP and spec can identify unique, non-nested cases in complete single-file reports. Known failed cases must pass again. Where identity is ambiguous, a rerun with skips cannot clear a failure. A filtered file wrapper alone counts as zero cases. Loading a file cannot confirm its cases. Native nonzero exits and tool errors override the text. Truncated or condensed output cannot confirm a pass.

Only a trusted, current verification with successful protection and the same workspace digest can supply a configured match. The command must be an unfiltered single-file `node --test` invocation with complete passing case details and no skips. Scheduling a check can spare a duplicate follow-up. Only its actual result counts, and it cannot clear an Agent failure.

Web checks each pass against the workspace. `workspaceDigest` binds a successful result to its observed version, including projects without `verify`. A subsequent evidence refresh can set `staleAfterPass` or `unconfirmedAfterPass` without erasing the original status or matches. Read the flags and `deliveryState` together. Older records may omit target and version metadata. Never infer it from candidate names. Workspace observations have time, byte and file limits.

A trusted Direct execution can request test evidence once within its budget, separately from `verifyRetries` and Planned review repair. An unresolved failure blocks delivery. Missing, skipped, unmatched, stale or unconfirmable evidence leaves a visible gap. Users may explicitly call `POST /api/tasks/:id/recheck` on the active task for such a gap even after configured checks passed. This starts another model run, which can edit files and incur charges. Adjacent `resumeOf` attempts on the selected branch retain unresolved failures. Prior passes cannot establish freshness for this attempt. An independent task starts over.

After a later pass the delivery card can still flag an earlier failure. It shows a lower bound at the 12-summary limit. A follow-up may quote the first recognizable short test invocation retained in those summaries as untrusted context. It skips sensitive, compound or possibly truncated examples. Inspect the complete history and check the original environment and filters. A separate environment passing does not establish recovery. The guidance cannot verify environment identity.

## Behavioral receipt gate

Configured Planned changes may carry `task.behavior` and `result.behaviorChecks=not_run|running|passed|failed|unconfirmed`. The plan, native command receipts, run IDs, original-request hash and workspace digest are durable. Incomplete/failed/stale behavior receipts keep `result.status=blocked` even if the static review says ready. A passing process result is still not complete behavioral acceptance; `resolutionClaimed=false` and `acceptance=unverified` remain. See [behavioral checks](behavior-checks.md) for permissions, current-version binding and recovery.

New production-calibrated tasks also expose optional `task.result.behaviorCalibration`, derived and strictly validated by `src/task/result.ts`. It is omitted when the saved task has no calibration state; legacy history is not assigned a new baseline. This is an API projection, separate from the persistent source evidence under `task.behavior.calibration`.

| Field under `behaviorCalibration` | Values / meaning |
| --- | --- |
| `baseline.status` | `pending`, `running`, `observed`, `unavailable`, `unconfirmed`. Derived for the current frozen plan and admissible baseline; an apparently observed run with invalid correction evidence is unconfirmed. `observed` can include expected nonzero reproduction results; it does not mean all checks passed. |
| `baseline.runCount` | Integer 0–4, counting all retained baseline admissions, including original, replacement and interrupted/recovery runs. Not a pass count or remaining repair budget. |
| `implementationStarted` | Boolean; once set, no new check design or baseline rebuild is admitted. Candidate executions can still be refreshed. |
| `correction.status` | `not_run`, `running`, `kept`, `replaced`, `unavailable`. Describes the single fresh reader-only diagnosis, distinct from code review. |
| `correction.consumed` | Boolean derived from the presence of a diagnosis record. Running, failed and interrupted attempts consume the opportunity too; continuation does not reset it. |
| `comparisons` | At most three rows `{checkId, outcome, sameOutput}`; empty while the active run purpose is baseline. Recomputed from native receipts rather than trusting stored comparison flags. |

Comparison outcomes are `changed_to_pass`, `unchanged_pass`, `pre_existing_failure`, `candidate_regression` and `unconfirmed`. The first four describe the failed/passed transitions of an admitted baseline and a usable candidate receipt; they do not prove a code defect or full requirement coverage. `sameOutput` is output-hash equality only. Missing/invalid baseline or diagnosis evidence remains blocking even if candidate/configured checks pass and a static review says ready. Product results do not expose or infer an external defect verdict from these observation labels.

Durable details include `task.behavior.runPurpose=baseline|candidate`, plan snapshots and native receipts in `task.behavior.calibration.runs`, and the diagnosis/source-quote hash evidence in `calibration.correction`. Do not confuse this baseline with the existing top-level Git/protection baseline. Raw saved comparison labels and an old passing flag cannot upgrade the derived result. The [calibration contract](behavior-calibration.md#production-calibration) defines correction admission and same-workspace recovery. No result field certifies acceptance or changes `resolutionClaimed=false`.

中文：新生产任务可在派生结果中提供 `behaviorCalibration`，分别展示基线状态/累计准入次数、实现是否开始、一次诊断的状态/是否消耗及逐项前后比较。`observed` 允许预期复现失败，`sameOutput` 只表示输出哈希一致；它们都不是具体缺陷或需求验收证明。缺少/无效基线不能由静态 ready 或候选通过豁免；历史无校准记录不补造此字段。四次为全部基线准入上限，继续不重置一次诊断机会。
