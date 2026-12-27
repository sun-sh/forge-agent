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
| `no_code_edits` | 没有观察到本任务修改代码文件 |
| `passed_after_edit` | 至少一个通过命令明确选择了候选测试，或没有候选时观察到通过摘要 |
| `failed_after_edit` | 仍有修改后的失败命令未成功复测，阻断交付 |
| `unmatched_after_edit` | 有通过记录，但未能把通过结果归到任何候选文件 |
| `zero_tests_after_edit` | 未得到有效通过，且看到零测试或全跳过摘要 |
| `missing_after_edit` | 发现候选，但未得到可用的测试结果，包括无法识别的输出 |
| `untested_no_affected` | 没有可用的通过结果，也没有发现候选，不单因此追问或阻断 |

`affectedTests` 是最多 12 个候选，`matchedTests` 是其中有匹配记录的子集。命令计数统计最后一次显式代码编辑后的调用次数，不表示测试用例数。成功复测前，`unresolvedFailedCommands` 保留最多 12 条失败命令摘要，`lastFailedCommand` 提示最近一条。可疑敏感命令会被替换，原始工具记录仍按会话权限管理。

匹配依赖 Pi 内置 Shell 的调用参数和可识别摘要。支持常见的 `node --test`、Vitest、Jest、pytest 文件参数，以及 unittest 和 Django 的模块标签。判断复测时保留大小写、筛选条件和未知选项，只规范化有限的路径写法、引号与展示选项。包脚本、复合命令、通配符或不熟悉的参数不展开。多文件命令出现跳过用例时，汇总通过无法证明哪个文件的用例实际运行。候选来自有限的文件名和目录搜索，匹配一个文件不证明其中每个用例执行，也不说明覆盖全部改动。项目 `verify` 与工具回执分别统计。

Web 会用工作区摘要逐条核对本轮通过的测试。`workspaceDigest` 记录所依据的版本，即使没有配置 `verify` 也会在项目证据刷新时核对。`staleAfterPass` 或 `unconfirmedAfterPass` 表示旧结果过期或无法确认。原始状态与匹配文件可能保留，消费方应一起读取标志和 `deliveryState`。历史记录缺字段时不反推匹配范围。文件观察有数量、时间和大小上限，详见[架构说明](architecture-deep-dive.md)。

可信项目中，Direct 每次执行最多触发一次测试补充提示，受当前预算约束。它与配置验证的 `verifyRetries` 和 Planned 审阅补证分别计数。提示后仍失败会阻断交付，缺失、零测试、未匹配、过期或无法确认的结果会留下证据缺口。用户可在当前活动会话显式调用 `POST /api/tasks/:id/recheck`，包括有此缺口但配置检查已通过的任务。它启动新的模型执行，可能修改文件、产生费用。仅沿同一分支相邻的 `resumeOf` 记录保留待复测失败，历史通过结果不会自动算作本轮通过。独立新任务重新开始。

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
| `no_code_edits` | No code-file edits observed for this task |
| `passed_after_edit` | At least one candidate was selected by a passing command, or a pass was observed with no candidates |
| `failed_after_edit` | An unresolved post-edit failure blocks delivery |
| `unmatched_after_edit` | A command passed but no passing result can be attributed to a candidate |
| `zero_tests_after_edit` | No usable pass and a zero-test or all-skipped summary |
| `missing_after_edit` | Candidates exist without usable test results, including unrecognized output |
| `untested_no_affected` | No candidates or usable passes. This alone triggers no follow-up or block |

`affectedTests` contains up to 12 discovered candidates. `matchedTests` records the matched subset. Run counters count command invocations after the last explicit code edit, not individual cases. Up to 12 unresolved failures appear in `unresolvedFailedCommands`, with the most recent in `lastFailedCommand`. Suspected sensitive commands are redacted. Existing session access rules still apply to the original tool records.

Matching uses built-in shell arguments and recognizable summaries. It understands common Node, Vitest, Jest and pytest file arguments and unittest/Django module labels. Rerun identity preserves case, filters and unknown options while normalizing a limited set of literal paths, quotes and display options. Package scripts, shell expressions and glob patterns are opaque. A multi-file run with skips does not establish which file passed. Discovery is a bounded naming heuristic. A match cannot prove every test in the file ran or establish behavioral coverage. Configured `verify` commands are evaluated separately.

Web checks each pass against the workspace. `workspaceDigest` binds a successful result to its observed version, including projects without `verify`. A subsequent evidence refresh can set `staleAfterPass` or `unconfirmedAfterPass` without erasing the original status or matches. Read the flags and `deliveryState` together. Older records may omit target and version metadata. Never infer it from candidate names. Workspace observations have time, byte and file limits.

A trusted Direct execution can request test evidence once within its budget, separately from `verifyRetries` and Planned review repair. An unresolved failure blocks delivery. Missing, skipped, unmatched, stale or unconfirmable evidence leaves a visible gap. Users may explicitly call `POST /api/tasks/:id/recheck` on the active task for such a gap even after configured checks passed. This starts another model run, which can edit files and incur charges. Adjacent `resumeOf` attempts on the selected branch retain unresolved failures. Prior passes cannot establish freshness for this attempt. An independent task starts over.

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
