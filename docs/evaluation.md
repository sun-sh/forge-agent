# Evaluation and evidence

## 中文摘要

每组结果只适用于报告记录的代码、模型、协议与预算。以下分别列出未发布改动、历史发布验证和真实模型对照。

### Pylint 真实模型复测（2026-12-28）

[完整复测与指纹](evaluations/pylint-live-2026-12-28.md)记录了 `cc29c94` 上的一道历史失败题，两组各执行一次。两份补丁均通过 1 个目标用例和 120 个保留用例。Direct 补丁被接受，原环境仍有失败未确认，交付受阻。关闭 Direct 扩展的对照组结束执行，因新增测试违反评测完整性规则而被拒收。两组完成且被接受均为 0/1，无法推断普遍解题率。后续提示修正尚未用真实模型复测。

### 未发布 · 原失败用例与逐文件补测（2026-12-28）

[36 个目标场景和固定源码样本](evaluations/direct-targets-2026-12-28.md)分别采用 `direct-targets-v1` 和 `direct-discovery-v1`。同一份场景脚本在首版 `8b01cea` 上符合 15/36，第二版符合 36/36。在独立断言失败的 21 个样例中，仍进入待验收的次数从 13 减至 0。最后一次执行触发补测追问的样例从 12 个增加至 20 个。报告保留了仍被阻断的正确改动。

在首版仓库中，67 份有直接导入者的源码里，首选测试确实导入该源码的数量从 43 变为 67。该仓库参与过调试，不能推算陌生仓库表现或分支覆盖率。这些场景与 12 月 27 日的回归有重叠，不合并为独立样本。这项脚本实验不计入真实模型成绩。

### 未发布 · Web Direct 交付回归（2026-12-27）

[16 个场景的逐项对照](evaluations/direct-delivery-2026-12-27.md)使用同一套 `direct-delivery-v2` 断言。开发版符合 16/16，基线 `bf09631` 符合 3/16。基线有 3 项仅缺新增的匹配字段，另有 10 项行为或提示差异。例子包括目标测试失败后运行无关的 `npm test`、测试通过后再改代码、区分修改前后的失败。

本地脚本生成模型回复，Pi 实际编辑文件、执行命令，Forge 通过 Web API 返回结果。另有浏览器回归核对文件、差异、执行记录及手动复查。这组测量只能说明这些软件行为。12 月 27 日的脚本实验未调用付费模型。

### 已发布版本 v0.3.2 的工程记录

该版本记录了 68 个测试文件，Ubuntu 1,026 条、Windows 1,029 条，另有浏览器冒烟验证。覆盖写入诊断、Direct 测试判定、Shell 修改后的过期检测、TAP 和 Node 24 摘要、候选测试发现、可选 Docker 沙箱与保护路径。此次开发版改动另行验证。

### 历史提交的真实模型评测与归因

- **真实模型对照实测（`a3a66a6` / `063fe73`，2026-12-24）**：[完整报告](evaluations/direct-vs-bare-pi-2026-12-24.md)在 3 个基线与参考解均验过的陌生仓库（`mwaskom__seaborn-3010`、`pylint-dev__pylint-7080`、`django__django-17087`，`gpt-6.2-sol` / `medium` / `repeat=2`）上同预算对比 **Forge Direct** 与 **Forge 关闭 Direct 扩展对照组**（历史标识 `bare-pi`）：
  - 基于首轮 trace 修复了 3 个真实工程缺陷（`063fe73`）并移除常驻 prompt/默认暴露的重复测试工具（`a3a66a6`），使 Forge Direct 请求总 Token 从 3.16M 降至 **1.98M（−37.3%）**、P50 耗时从 158.0s 降至 **123.6s（−21.8%）**，0 基础设施失败、0 误追问、0 回归（优化版仍较关闭扩展组多用 31.1% 请求 token，其中 95.7% 为缓存读取）。
  - 官方通过率方面，两组持平，均为 **4/6**（`seaborn` 2/2、`django` 2/2、`pylint` 0/2）。这组样本未显示解题率提升。`v0.3.2` 仅修复证据判定边界与浏览器 CI，未重跑付费模型。

- **逐题失败归因（`eacb62f`，2026-12-24）**：[18 次执行逐题归因报告](evaluations/failure-attribution-2026-12-24.md)核查每条运行的补丁与官方测试日志，确认 17/18 非空补丁均准确找到目标文件且 0 回归；`pytest-8906` / `sphinx-8506` 主要受未公开精确文案与历史 AST 切分影响，而 `xarray-4094` 在 `planned` 上的 2 次未交付（1 次通过却误拦、1 次空补丁）均来自 `behavior_plan` 交接门禁。
- **架构优化前后同题集对照（`eacb62f` vs `1b32733`）**：[2026-12-24 报告](evaluations/swebench-ablation-2026-12-24.md)在完全相同的 3 个陌生仓库（`xarray-4094` / `pytest-8906` / `sphinx-8506`）上复测：`InspectReadGuard` 将 `planned` 总 Token 从 9.84M 压降至 **3.77M（−61.6%）**，`xarray-4094` 单题从 4.02M 降至 **544K（−86.5%）**；`DirectEvidenceGate` + `AffectedTestDiscovery` 在 `direct` 路径稳定生效（2/6 通过，1.70M Token）；但 `planned` 仍受 `behavior_plan` 交接脆弱性影响（1/6 通过，0/6 完成），进一步验证了保持 Direct/Adaptive 默认的工程判断。
- **陌生仓库改造前基线（`1b32733`）**：[2026-12-23 报告](evaluations/swebench-ablation-2026-12-23.md)使用 `gpt-6.2-sol`（`openai-responses` / `medium`）跑 3 个未测过的陌生仓库 × 每组 2 轮（18 次执行）；三组官方通过均为 2/6，Direct / Planned-no-review 误完成 4/6，Planned 为 0/6 误完成且 0/6 误拦，但 4 次阻断均来自宿主证据/基线/验证门禁，且总 Token 为 Direct 的 6.99 倍。
- **当前发布的 reviewer 边界**：[2026-11-16 固定补丁实验](evaluations/reviewer-boundary-2026-11-16.md)中 Flask 目标命中 0/3、Matplotlib 目标命中 1/3，两个正确对照各 3/3 放行；原生边界证据准备为 0/4，因此假设未获资格验证，也不能据此宣称存在理论上限。
- **较早 SWE-bench 三组比较**：[2026-11-12 报告](evaluations/swebench-ablation-2026-11-12.md)包含 5 道 issue、每组每题 3 次；Direct / Planned-no-review / Planned 官方通过为 9/15、11/15、9/15，正确且完成交付为 9、11、5。它绑定旧代码，不证明规划或 reviewer 普遍更强。

按主题浏览全部[历史协议、结果和保留失败](README.md)。无模型 fixture/CI 证明工程链路，不代表模型编码质量。

## English overview

The [December 28 live Pylint rerun](evaluations/pylint-live-2026-12-28.md#english-summary) used `cc29c94` for one attempt per arm on a known miss. Both patches passed official grading. Direct stopped with local test failures, while the control finished with an integrity violation. Neither completed an accepted delivery. Subsequent prompt changes remain unmeasured on live models.

The [December 28 target comparison](evaluations/direct-targets-2026-12-28.md#english-summary) records 15/36 sets of assertions met on `8b01cea` and 36/36 on the candidate. Cases with failed independent assertions reaching user review fell from 13 to 0, while cases triggering a final-attempt follow-up rose from 12 to 20. First-choice direct import matches rose from 43/67 to 67/67 in a pinned sample from this repository. These selected checks overlap the earlier suite and do not measure model quality or behavioral coverage.

The [unreleased Web Direct comparison](evaluations/direct-delivery-2026-12-27.md) checks 16 scripted scenarios under `direct-delivery-v2`. The candidate met all 16 sets of assertions. Baseline `bf09631` met three, lacked only the new target metadata in three, and differed in behavior or guidance in ten. A local fixture supplied the model turns. The tools, repository and commands ran locally. The v0.3.2 release checks and [December 24 live-model comparison](evaluations/direct-vs-bare-pi-2026-12-24.md) remain separate historical results. Both live arms resolved 4/6 attempts.

The latest fixed-patch reviewer qualification missed its preregistered threshold. Native evidence was unavailable in all four cases. The older five-issue SWE-bench ablation is tied to its recorded revision. Individual reports preserve their own protocols, failures and fingerprints.

## Final boundary-evidence qualification — 2026-11-16

The [final preregistered four-patch × three-review batch](evaluations/reviewer-boundary-2026-11-16.md) retains all 12 outcomes: Flask 0/3 and Matplotlib 1/3 targeted findings, one related Nx2 block, controls 3/3 each and two duration abstentions. Native preparation is attributable in 0/4 cases, failing eligibility before calls; this does not qualify usable-boundary efficacy or prove a theoretical ceiling. All 30 frozen harness/source/dist files remain unchanged through execution. Per-call timing preserves the slow Flask r3 median and two censored calls. Mechanism expansion stops; Planned remains experimental. See [release limits](reviewer-limits.md).

## Reviewer call-latency diagnostic — 2026-11-16

The [fixed-input measurement](evaluations/review-call-latency-2026-11-16.md) records six calls with a 9.2795-second successful median, 28.173-second maximum and 0.813-second median first content. This sample does not reproduce the registered slow-median threshold or establish the causes of old timeouts. The [registered fixed-input protocol](evaluations/review-call-latency-protocol-2026-11-16.md) measures hook-observed individual provider calls with the previous Flask handoff, unchanged standard limits and explicit censoring. It does not backfill old call timings, replace prior abstentions or add a detection-rate sample to the compatibility replay. See [instrumentation and native evidence](reviewer-diagnostics.md) for persistence, 60-second routing and attribution limits.

## Result semantics and unchanged quality denominators

[Execution versus acceptance](task-results.md) now reports implemented-but-unverified results without a behavioral-attestation contract. Official resolution and finished-but-unacceptable metrics retain their original definitions; relabeling the six Direct failures does not improve 9/15 resolution or erase six unsuccessful finished outcomes. Explicit resolution claims are counted separately, with a null error rate when there are no assessed claims. Historical reports and missing claim fields remain untouched. This reporting change adds no model calls and has no new coding-quality score.

## Compatibility review intervention — 2026-11-16

The [preregistered fixed-candidate replay](evaluations/reviewer-compatibility-2026-11-16.md) retains all 12 reviews: one targeted Matplotlib Nx1 finding, no targeted Flask endpoint-exception finding, two failing-candidate acceptances and three duration-budget abstentions. Both controls retain 3/3 acceptance, so the rollback threshold is not triggered, but the efficacy threshold is not met. All four original snapshots lack calibration: this replay measures A/B model judgments, not the separate C host constraint. Raw/normalized/effective verdicts, exact fingerprints, source limits and engineering failures/rechecks are retained; no new resolution or completion-safety claim is made.

## Original-image behavioral-gate qualification — 2026-11-14

The [four frozen upstream candidates](evaluations/behavior-upstream-2026-11-14.md) retain an infrastructure attempt, a first four-stop run and a separate convergence revision. In the revised run, Astropy/SymPy each pass three native checks and deliver; Flask stops on invalid check expectations/environment compatibility, and Matplotlib stops before a plan on output-budget exhaustion. Neither stop demonstrates detection of the historical official defect. All four final reviewers return ready. Code/image/patch/harness fingerprints and all outcomes remain separate; no new SWE-bench resolution score or causal quality gain is claimed.

## Frozen-check baseline calibration — 2026-11-15

The [offline baseline/candidate report](evaluations/behavior-calibration-2026-11-15.md) retains 18 native Pi programmatic shell executions and zero new model calls. All three Flask checks fail with identical outputs before and after the patch; Astropy/SymPy reproductions distinguish their known source versions, and Matplotlib stays unavailable. No new resolution score or historical miss repair is claimed. Runtime output-headroom changes have separate fixture evidence.

## Native behavioral gate diagnostic — 2026-11-14

The [three retained real-model attempts](evaluations/behavior-native-gate-2026-11-14.md) exercise a fixed correct/defective pair through actual independent check design, native parent Pi commands and final review. Attempts 1/2 block the correct candidate due to check-plan format errors. After specific schema feedback, attempt 3 uses one frozen plan: three checks pass for correct and fail for defective, with external assertions agreeing after saved decisions. This is one explicitly specified miniature task, not repair of the 12 upstream reviewer misses, a new SWE-bench score or a reliability estimate. Fingerprints, unknown prices and earlier failures remain separate.

## Retained upstream review replay — 2026-11-14

The [fixed upstream-candidate replay](evaluations/review-upstream-replay-2026-11-14.md) reviews four original Planned patches three times each, without regenerating implementations or revealing official labels. At its frozen revision `48a808e`, the reviewer accepts all six reviews of the two officially failing Flask/Matplotlib patches, accepts five reviews of the two officially passing patches, and times out once on Astropy after six turns. There are no concrete defect blocks and no demonstrated qualification of the old misses. Exact source trees/patches, historical native receipts, all outcomes, a distinct model/service identity and six zero-review preparation failures are retained. This is not a new official resolution score or an end-to-end completion-gate run; it does not justify default independent review or scaling another coding ablation before addressing the mechanism.

## Reviewer outcome and counterexample qualification — 2026-11-13

[Structured review outcomes](review-outcomes.md) distinguish budget exhaustion, insufficient evidence and concrete defects. The [paired real-model diagnostic](evaluations/review-counterexamples-2026-11-13.md) retains 24 reviews over two fixed synthetic mechanisms. Both prompts block 6/6 defective candidates and accept 6/6 correct candidates, with no demonstrated decision gain and at most four turns. It retains the pre-model oracle failure and does not qualify the historical upstream Flask/Matplotlib misses; code/suite fingerprints and all repetitions are in the allowlisted aggregate.

The [single no-tests candidate probe](evaluations/review-no-tests-2026-11-13.md) injects a source change without executing the explicitly requested test suite. With a real syntax-only host check and real independent reviewer, the actual controller blocks it; tests run only after the saved decision pass 3/3. The report retains an inaccurate `code_defects/fix_code` recovery label for the missing execution step, the pre-model startup failure and exact fingerprints. This observation neither proves general safety nor qualifies upstream misses; no product policy changed.

## SWE-bench Lite adapter

The manual workflow accepts one or more frozen instance IDs. New reports record `promptPolicy=preserve-test-tree-v1`. All arms must leave the test tree and verification configuration intact, including new files. Additional reproductions belong outside the repository. This rule applies to the benchmark only. A changed harness fingerprint prevents resuming older executions under the new wording.

The TSV appends `integrity`, `test_files_changed`, `delivered_accepted` and `task_status` to the previous columns. An unassessed delivery stays blank. For assessed patches, `delivered_accepted` requires both `forge_completed` and `accepted`. The workflow exit code still follows patch acceptance. The retained-patch grader accepts `direct`, `bare-pi`, `planned` and `planned-no-review`. The default ablation still runs only the three original arms.

Real and regrading Actions jobs upload a separate directory of grading evidence. It retains the package, harness, validation, patches, official reports, structured results and a minimal task snapshot for reclassification. It omits session content, provider settings, raw model errors, controller requests and command logs. `projection.json` records original and published hashes for files changed during export. A protected value found in a staged real-run file prevents upload. Older artifacts remain unchanged. Full conversation replay requires the original private evidence. The retained-patch grader needs no provider credentials and makes no model calls.

The [portable SWE-bench protocol](evaluations/swebench-lite-2026-11-10.md) and [GitHub Docker smoke](evaluations/swebench-lite-github-smoke-2026-11-11.md) fixes the official 300-instance snapshot, a seeded 20-task/12-repository cohort, harness commit, and explicit budgets. A dedicated controller runs Forge in task-image containers, then submits complete patches to fresh containers through official execution/parsing/grading. Gold patches, hidden tests and grading records stay outside model workspaces. Official resolution is separate from Forge completion and test-preservation acceptance; missing/invalid test evidence remains infrastructure data.

Import/prepare and JavaScript/Python fixture checks run on the current Windows host. The repository also provides a manual GitHub Actions workflow for a small real-model Linux/Docker run; it requires explicitly configured `FORGE_BENCHMARK_API_KEY` and `FORGE_BENCHMARK_BASE_URL` secrets, validates baseline/gold first, and uploads official resolution beside Forge completion and infrastructure status. The existing GitHub smoke remains a no-key plumbing check. The prepared cohort is not a benchmark result until the real workflow is dispatched and its artifact is reviewed. The guide includes immutable image/package identity, required validation, and resuming assessed successes and failures under identical conditions.

The [first GitHub real-model attempt](evaluations/swebench-real-github-2026-11-11.md) validated all three baseline/reference pairs but was blocked by the configured Provider's `403: Your IP address is not allowed` response before any model token or tool call. It is retained as an infrastructure failure, not a 0/3 model result. The evaluator now propagates that failure and excludes the empty patch from official model scoring.

## Completed SWE-bench workflow comparison — 2026-11-12

The [three-arm report](evaluations/swebench-ablation-2026-11-12.md) and [allowlisted per-run aggregate](evaluations/swebench-ablation-2026-11-12.json) retain 45 executions over five issues: Direct / planned-no-review / Planned resolve 9/15, 11/15 and 9/15. Correct completed deliveries are 9, 11 and 5; false completions are 6, 4 and 4. Planned blocks four patches that pass official grading and consumes 2.74× the Direct request tokens. This does not support default independent review or prove a general planning benefit. Adaptive remains the default.

The original Planned report misclassified six workflow stops as infrastructure; all original rows are preserved. A separate keyless official regrading run uses identical patches and snapshots, produces zero model calls, retains original verdicts and brings official assessment to 15/15 with zero true infrastructure failures. Runtime dist hashes, image content IDs, model/harness identities and limits match across arms; all fingerprints are in the report. The follow-up receipt handoff and UI/classification changes postdate the model measurements and do not inherit their quality scores.

## Command-evidence repair-path regression — 2026-11-12

The [targeted real-model report](evaluations/review-command-evidence-2026-11-12.md) and [allowlisted aggregate](evaluations/review-command-evidence-2026-11-12.json) run the repaired code on Astropy and SymPy once each: both officially resolve and complete Forge delivery, with no false completions, integrity failures or infrastructure failures. SymPy’s reviewer receives five command receipts. Astropy initially has none and is correctly blocked, then uses one bounded repair, actual test receipts and a fresh review to finish. Its 111 turns and 563.7-second execution remain an efficiency concern. These purposively selected new model samples do not replace the original ablation or establish a general reviewer benefit.

Final runtime CI at the measured code revision passes four OS/Node combinations, with 50 test files and 704 Windows / 701 Ubuntu cases plus tarball checks. A retained earlier mixed-source local check failure is distinguished from clean final CI in the report.

## Review budgets and receipt policy — 2026-11-13

The [two-run report](evaluations/review-budget-evidence-2026-11-13.md) and [allowlisted aggregate](evaluations/review-budget-evidence-2026-11-13.json) retain four fresh real-model executions. Both runs officially resolve Astropy and SymPy; the first delivers only Astropy because an overly strict missing-reproduction rule blocks SymPy, while the corrected prompt's new samples deliver both. No reviewer exceeds five turns, so this does not attribute success to the larger 40-turn budget. Changed patches, generated acceptance and inline test evidence prevent a causal prompt-only comparison. The subsequent one-shot evidence follow-up is covered by host-state and real Pi shell/reviewer fixture tests, not those earlier model runs. Old failures, budgets and code fingerprints remain immutable.

## Conversation qualification and five-task repetition — 2026-11-10

The [conversation qualification](evaluations/conversation-stability-2026-11-10.md) records per-chat navigation/configuration, genuine Pi history tools, retained timeout diagnostics, a final 48-file / 669-test local check, final isolated Edge acceptance and clean tgz installation. One seeded real-model history task separately passed all ten functional gates. This does not establish retrieval recall or host filesystem isolation.

The [latest real-model ablation](evaluations/deepseek-current-ablation-2026-11-11.md) reran the five miniature tasks on the current revision with DeepSeek V4.1 Flash: `direct`, `planned` and `planned-no-review` each passed 15/15, with zero false completions and zero infrastructure failures. The median execution times were 31.2, 75.8 and 46.8 seconds respectively. Planning and review produced no quality lift on this easy suite, while adding token and latency overhead; the result supports adaptive execution as the default and does not establish a large-repository or SWE-bench score.

The [five-task Direct SWE-bench baseline and Astropy repair](evaluations/swebench-direct-baseline-2026-11-12.md) is the first larger-repository pilot on the official workflow. Before the gitlink repair, 12/15 runs reached official grading: 6 resolved, 6 false completions and 3 Astropy infrastructure failures. A targeted Astropy rerun after the repair resolved 3/3 with no infrastructure failures. The full cohort must be rerun at the repaired code revision before treating the baseline as final.

The [final repaired Direct baseline](evaluations/swebench-direct-final-2026-11-12.md) completes that rerun on the repaired revision: 15/15 runs reached official grading, 9 resolved, 6 were false completions, and infrastructure failures were 0. Scikit-learn, Astropy and SymPy resolved in all repetitions; Flask and Matplotlib produced the six false completions. This is the current Direct reference for a later Planned/reviewer comparison.

The [five-task, three-workflow report](evaluations/five-task-ablation-2026-11-10.md) retains 45 real DeepSeek V4.1 Flash executions: three repetitions for each of five miniature repository tasks in each arm. Direct, planned and planned-no-review all passed 15/15 with zero observed false completions. Median execution times were 36.6, 79.3 and 54.2 seconds respectively; no quality gain was demonstrated on these easy tasks. Each protocol records its own code/suite identity. These results do not replace complex upstream issue or hours-long recovery/compaction evaluation, and earlier failures remain below.

## Public web and empty-verification recovery — 2026-11-10

The [targeted real-model regression](evaluations/network-empty-verification-2026-11-10.md) retains an initial ten-minute shell hang and a separately fingerprinted revised run that passed all eight gates for public search, official-document reading, HTML delivery, empty verification and final host/index agreement. The revised run took 191.4 seconds. It validates this specific execution path; it is not a visual-quality benchmark, a controlled timeout ablation or a general reliability rate.

Local regression qualification for this change: typecheck, build, browser smoke and clean tarball installation passed. A full 47-file / 653-test run retained one 15-second resumed-settlement timeout (652 passed). Only that multi-stage recovery wait was calibrated to 30 seconds under a 60-second lifecycle budget, and the entire 42-test working-mode file then passed. The other 46 files passed in the preceding full run; this is grouped revalidation, not a claim that a later single full check or new remote CI run was green.

## Configured-check planning regression — 2026-11-10

The [planning regression](evaluations/deepseek-planned-delivery-2026-11-10.md) ran DeepSeek V4.1 Flash once on config-normalize-cross-file during the initial diagnosis. This task has configured checks and does not exercise the empty-verification failure. Held-out assertions, host verification, workspace integrity and Forge task completion all passed (1/1); false completions were 0. The run used 11 model requests, 15 tool calls and 79,781 request tokens over 87.1 seconds, with one independent review and no repair. The report base revision was 3032f71 with then-uncommitted diagnostic edits, represented by the recorded harness fingerprint. It predates the empty-verification and network-tool fixes and does not validate them. It does not establish a general planned-versus-direct quality gain.

## Focused review and clean-task comparison — 2026-11-10

The [focused-review report](evaluations/focused-review-2026-11-10.md) separates
paired candidate review from a clean natural task. Both prompt policies accepted
3/3 correct candidates and blocked 3/3 defective ones; focused review consumed
32.6% fewer request tokens on these six candidates. The separate natural-task
batch ran three repetitions per workflow under a frozen budget and rotated order:
direct, planned and planned-no-review each passed 3/3, with no observed quality
benefit from review. The adaptive default remains appropriate for that task.
Aggregates retain individual results, effective limits and code/suite fingerprints;
these small samples do not establish general reviewer accuracy or coding gains.

## Structured handoff and Chinese intent regression

The [structured-handoff experiment](evaluations/structured-handoff-2026-11-08.md)
and [allowlisted aggregate](evaluations/deepseek-structured-handoff-2026-11-08.json)
exercise a Chinese implementation request that the hint rules leave undetermined.
The initial batch passed 1/2: planned execution safely stopped at a valid JSON brief
preceded by findings prose. After a bounded parsing fix, the separately fingerprinted
batch passed 2/2 external runtime/declaration checks, protected-file checks and host
completion gates. Planning carried 11 criteria through exact review coverage.
The initial failure remains public; these are small regressions, not model rankings
or a real-model compaction/independent-reviewer experiment.

## Runtime depth and repository failure analysis

The [reviewed experiment and failure analysis](evaluations/runtime-depth-2026-11-08.md)
and [allowlisted aggregate](evaluations/deepseek-runtime-depth-2026-11-08.json)
cover five small tasks in both workflows, repeated execution on a pinned
third-party repository, and one explicitly requested two-child integration.
The initial repository batch exposed an `Extend` task-routing defect and an
unrelated ambient-type oracle failure. Its raw results remain separate from the
corrected protocol; failures were retained rather than removed from the record.
The corrected repository runs passed 4/4; the small suite passed 10/10.
These are small engineering regressions with different runtime fingerprints,
not a competitor benchmark or measured memory/multi-agent quality gains.

The [review-ablation diagnostic](evaluations/review-ablation-2026-11-09.md)
and [allowlisted aggregate](evaluations/deepseek-review-ablation-2026-11-09.json)
retain the initial 3/9 batch and a separately fingerprinted 3/3 regression.
One small task and differing repetition counts/budgets do not establish a
planning or independent-review benefit. A separate empty-directory real-model
run created index.html and stopped honestly at missing verification.

The [reviewer fault-injection challenge](evaluations/review-challenge-2026-11-09.md)
adds a separate diagnostic for the missing signal. It injects one known hidden
defect after implementation and before verification in an isolated fixture.
In the real DeepSeek run, planned review detected and repaired it (1/1), while
planned-no-review completed the host flow and was rejected by the held-out oracle
(0/1, one false completion). This supports the reviewer repair path for that
synthetic defect only; it is not a natural-task quality estimate.

## Reviewed real-model regression

The [2026-11-08 aggregate](evaluations/deepseek-small-task-2026-11-08.json) records
DeepSeek V4.1 Flash on `config-normalize-cross-file`, using an isolated project and
home with medium reasoning effort. Adaptive and planned execution each passed the
external assertions, protected-file integrity check and current-version verification.
Adaptive execution took about 30 seconds including setup; planned execution took
about 69 seconds, with about 8 seconds in inspection. Adaptive did not run a model
review; planned review returned `ready`. Both reported unknown cost because the
model catalog had no prices.

This is one small task with one run per workflow. It checks the changed delivery
path and does not establish a speed comparison, larger-repository quality or an
industry ranking. The aggregate identifies the modified-tree base and harness
fingerprint; private transcripts and provider credentials are excluded.

This repository includes regression tests for the supported Pi-backed product,
a browser acceptance script, and a small coding-task evaluation harness. They
answer different questions and must not be combined into a frontier-performance claim.

## Latest real-model pilot

The [DeepSeek pinned-repository pilot](evaluations/deepseek-swe-multilingual-pilot-2026-11-09.md)
is the first public result from the fixed third-party cohort. The cohort has 20
tasks, of which 11 passed baseline/reference validation and 9 were skipped before
any model request. A one-task Axios extraction was then run once in each workflow:
direct produced one false completion because protected files changed after the
oracle and verification passed; planned reached its time budget and left a
Windows test-process cleanup failure before verification/review. These are real
observations of the current protocol, not a 20-task model score. The report keeps
the suite and harness fingerprints, token breakdowns, unknown cost, and the
distinction between model outcome and infrastructure failure.

| Command | What it establishes |
| --- | --- |
| `npm run check` | Types, active regression tests, build and CLI/bin integration. |
| `npm run eval:repo -- --suite evals/repositories/forge-provider-removal.json --prepare` | Inspect the fixed public repository commit, commands and oracle fingerprint without running repository code or a model. |
| `npm run eval:repo:validate -- --suite path/to/suite.json --trust-suite --repeat 3` | Run baseline and a known-correct `referencePatch` in separate fresh workspaces for every repetition; no model is called. |
| `npm run eval:repo -- --suite evals/repositories/forge-provider-removal.json --model provider/model --workflow both --repeat 3 --trust-suite` | Execute a reviewed suite in temporary pinned worktrees for local sources or fresh clones for HTTPS sources, with independent external acceptance and false-completion reporting. |
| `npm run eval:repo -- --suite path/to/suite.json --model provider/model --workflow both --trust-suite --validation path/to/cohort-validation.json` | Reuse baseline/reference validation for the matching suite fingerprint; invalid tasks are explicitly skipped before any model request. |
| `npm run test:web` | A real Chromium browser can operate the local Web client against a local fixture model. |
| `npm run eval:smoke` | Five scripted solutions execute through actual Pi tools and forge-agent's workflow, then pass independent assertions and completion checks. No model coding judgment is measured. |
| `npm run eval:agent -- --model provider/model --workflow direct` | Runs the five public tasks through adaptive/direct execution against the selected real model. The evaluator copies the selected Forge model catalog and credentials into an isolated evaluation home, sends task content to that provider, and incurs its usage. |
| `npm run eval:agent -- --model provider/model --workflow planned` | Runs the same tasks through the explicit staged workflow for comparison. |
| `npm run eval:agent -- --model provider/model --workflow both --repeat 3` | Repeats both workflows with the same task set and records run number, variance-relevant metadata, and aggregate metrics. |
| `npm run eval:agent -- --model provider/model --workflow ablation --repeat 3` | Runs evaluator-only `direct`, `planned` and `planned-no-review` arms. Production requests cannot disable planned review. |
| `npm run eval:agent -- --model provider/model --workflow ablation --review-challenge --task config-normalize-cross-file` | Runs the isolated reviewer fault-injection diagnostic; planned arms receive a known hidden defect, and the report labels synthetic results separately. |

Before a real run starts, the harness performs one model-availability check. By
default it reads the current Forge home; use `--config-home <path>` to choose a
different source. It copies only `models.json` and `auth.json` into the isolated
home, never reuses the source session or task directories, and fails before the
first task when the requested model is unavailable. Credentials are not printed
or included in the report. Pass `--home <path>` when the isolated evaluation
home itself should be retained; with an explicit `--home`, populate it first or
combine it with `--config-home`.

Results are written to `.forge-agent/evals/<timestamp>/report.json`, with one evidence
file per task. Reports distinguish `scripted-smoke` and `real-model` explicitly.
Each task reports `heldOutPass`, `verificationGate`, `workspaceIntegrity`,
`taskCompletion`, and `qualityPass`, alongside latency, repairs, tool calls,
tokens, cost, and Pi session statistics. Execution budget totals include model
turns, tool calls, tokens, and cost charged by managed read-only child agents;
the parent Pi transcript statistics remain available separately. The report also includes the Git
revision, suite version and fingerprint, Node/platform/Pi versions, workflow,
repeat number, p50/p95 latency, and aggregate rates for these gates. The
workspace and evaluation home are isolated by default; use `--home` when a
retained home is needed for inspection. `report.byWorkflow` keeps workflow totals
separate: completed runs, false-completion rate, review calls and repairs,
p50/p95 execution time, tokens and cost. Unknown pricing remains `null`.

The public suite checks bound handling, strict port parsing, stable duplicate
removal, normalization across a two-file module, and safe path joining across a
two-file module. Hidden assertions live outside the task workspace. The
evaluator also detects edits to the visible test and an unrelated user file.
These are small public tasks, not private or adversarial benchmark cases, and
the agent still runs with the launching user's permissions. Use an isolated
account or container if the evaluated model or tools are not trusted.

For an orchestration comparison, run both workflows with fixed settings and
repeat them when variance matters:

```powershell
npm run eval:agent -- --model provider/model --workflow direct
npm run eval:agent -- --model provider/model --workflow planned
npm run eval:agent -- --model provider/model --workflow both --repeat 3

# If the credentials live in another Forge home:
npm run eval:agent -- --model provider/model --config-home C:\path\to\forge-home --workflow both
```

Compare actual task assertions, unrelated changes, gate failures, repair count,
duration, requests/tokens and cost. Do not assume that extra stages improve every
task; retain direct execution when it has better measured latency or reliability.
Keep model/provider, reasoning, Pi version and prompt/task set fixed, report the
number of runs and variance, and add repository-level tasks before generalizing.

Use `--thinking medium` to fix the requested reasoning level; each result records
the effective level returned by the session. `eval:agent` also accepts `--task
<id>` for focused failure reproduction. Version 4 of the small suite explicitly
requires invalid retry values to fall back to 3 without rounding or clamping;
older prompts left this ambiguous. Keep their original reports separate when
comparing runs.

Each gate is recorded independently, including when hidden assertions fail after
the host reports completion. Such an outcome counts as a false completion.
Final session snapshots and tracked Git diffs are retained under `evidence/`
before temporary workspaces are removed. These are local diagnostic artifacts:
transcripts and command outputs need review before sharing. Credential stores
are not copied into reports. Reports retain the configured model pricing; when
all prices are zero, aggregate cost is `null` (unknown), not a claim of free usage.

The scripted smoke path validates tool execution, evidence, completion gates,
and evaluator integrity. It does not measure model coding quality. No
real-model benchmark result on a complex repository is currently claimed by
this implementation, and five small public tasks cannot support an industry
ranking.

### Frozen-budget comparisons and paired reviewer diagnosis

The small-task evaluator accepts an explicit `--budget path/to/limits.json`.
It copies only model/auth configuration into its evaluation home and writes the
same validated budget for every arm. Its schema-5 report records effective limits,
execution-only timing separately from setup/total latency, and the exact schedule.
Arm order rotates by task and repetition (`counterbalanced-cyclic-v1`); three
repetitions balance each arm's position within a task. This reduces fixed-order
bias but does not eliminate provider-load or cache effects.

`npm run eval:review -- --validate-only` first checks paired correct/defective
candidates with external assertions, without calling a model. Correct candidates
must pass, defective candidates must fail, and both must pass the deliberately
limited visible check. Validation failure prevents all model requests.

`npm run eval:review -- --real --model provider/model --thinking medium --repeat 3 --budget path/to/limits.json`
compares `baseline-v1` and `focused-v2` prompts on the same fixed candidates.
The former reconstructs the prior verbose handoff on the current child runtime;
it is a prompt comparison, not execution of an old product release. Both use
fresh independent Pi reader sessions, the same model/effort and identical budgets.
Candidate directory names are random; correctness labels and held-out oracles do
not enter the prompt. Reports preserve every verdict, exact acceptance coverage,
workspace integrity, usage, delay and code/suite fingerprints. Invalid or
unconfirmed decisions are abstentions, not successful negatives. Recall includes
all defective candidates in its denominator; false-positive rate includes all
correct candidates. Blocking a labelled defective candidate does not establish
that every textual finding is accurate, so retained findings still need review.
These small diagnostics measure review decisions; natural-task workflow results
remain separate.

### Three-arm review ablation

`--workflow ablation` runs `direct`, `planned`, and `planned-no-review` on the
same tasks with the same model, reasoning setting, budget and repetition count.
The last arm retains inspection, planning, implementation, verification,
protected-path checks and finalization, skipping only the independent reviewer.
It is admitted only by the evaluator's programmatic gateway option; ordinary
Web prompts cannot request it, including after a session is restored.

Use this to compare delivery success, false completions, tokens, execution
latency and known cost. Reports retain review calls, review-triggered repairs
and format retries. Parent budgets include reviewer usage. `falseCompletionRate`
uses completed runs as its denominator; a workflow that never completes has a
`null` rate. Scripted smoke only checks that the three arms and measurements
work; real-model repetitions are required for conclusions.

`--review-challenge` is intentionally different from a normal ablation. The
evaluator writes a task-defined faulty implementation after the model's
implementation phase and before host verification. The normal `planned` arm
can use the independent reviewer and bounded repair; `planned-no-review` cannot.
Use the resulting report to test the reviewer mechanism, then keep its result
separate from clean-task completion rates. The hook is programmatic-only and is
not reachable through production Web requests.

### Protected content in the product

The evaluator configures the same `protect` delivery gate as the CLI and Web
product. Fingerprints are captured before model tools, and automatic repair
retains that baseline. An unchanged protected tree is required even when tests
pass; command success and protection failure remain separate fields. The
external oracle and integrity observation remain independent checks against
false completion. This observes final content; it does not prevent transient
writes or replace operating-system isolation.

## Pinned repository evaluations

`scripts/evaluate-repository.mjs` accepts a strict versioned JSON manifest.
Each task needs a unique ID, local/HTTPS source, immutable 40/64-character Git
revision, prompt, setup commands, at least one verification command, protected
files and an independent standalone Node oracle. A task may also provide a
`testPatch`; when present, the runner applies it only around the external oracle
and reverses it before checking workspace integrity, so the agent never sees
held-out tests during its run. `dirtyFiles` can seed existing user work. The oracle receives the workspace as `process.argv[2]`; it must be
within the suite directory and cannot use an escaping symlink. The manifest
and oracle bytes determine the fingerprint.

One public-repository example asks for revision-checked provider deletion
at a pinned Forge commit where that capability is absent. It checks stale writes,
unrelated-provider preservation and credential removal beyond visible regressions.
It is one public development task, not an unbiased benchmark or a published
real-model result. A second example, `yocto-queue-bounded-drain.json`, extends a
fixed third-party repository's lazy drain iterator and TypeScript declaration.
Its external oracle checks partial consumption, undefined values, invalid limits,
queue integrity and real declaration compilation. Direct test-dependency versions
are explicit; the upstream repository has no lockfile, so transitive dependency
resolution remains a reproducibility limit. Review the JSON and oracle before execution.

A failing baseline alone does not validate an oracle. Test a known-correct
implementation and meaningful incorrect variants under the same prepared
compiler/dependency environment. The drain oracle uses `types: []` for its
browser-neutral declaration checks so unrelated ambient Node definitions cannot
invalidate acceptance. A regression verifies both that isolation and rejection
of wrong runtime behavior and parameter declarations.

The runner creates a temporary worktree for a local source mirror (or clones an
HTTPS source without hardlinks), checks out the exact revision, runs reviewed
setup, seeds dirty files and configures the checks. It refuses symlinked/sensitive
fixture paths and rejects repository/legacy configuration that overrides the
suite's verification. The baseline oracle must fail before the model starts.
Before publishing a cohort comparison, separately confirm that a known reference
patch passes the same held-out oracle. A non-zero baseline alone does not validate
an oracle; `scripts/validate-repository.mjs` runs this check in a separate fresh
workspace for each baseline and reference repetition, retaining failures.
A copy of the oracle stays outside the project; afterward its assertions,
protected hashes, effective configuration, host completion and verification must
all pass. The default per-execution budget follows the Web host: 90 minutes,
240 model turns, 500 tool calls, 300,000 generated tokens, cumulative request
tokens disabled, and 40 dollars of configured cost;
a provider's single response can cross a limit before usage is available.

### Validation gate for a fixed cohort

For a multi-repository comparison, validate every task before spending model
requests. The validation artifact records the suite fingerprint and the result
of running both the baseline and a known-correct reference patch in the pinned
environment. `npm run eval:repo:validate` ships this model-free validator.
Each task supplies a `referencePatch` relative to the suite directory; its bytes
are included in the suite fingerprint. The model evaluator never applies that
patch. Missing references invalidate the task without executing code. The
validation artifact includes this required shape:

```json
{
  "suiteFingerprint": "<fingerprint from --prepare>",
  "valid": 1,
  "total": 2,
  "results": [
    { "id": "task-one", "valid": true },
    { "id": "task-two", "valid": false, "error": "Reference oracle failed" }
  ]
}
```

Include exactly one result per suite task. The validator retains per-task JSON,
setup/oracle logs, repetitions and cleanup failures. `valid` requires baseline
failure and reference success in every repetition without infrastructure faults.
An externally authored artifact remains an assertion by its author. After
reviewing the commands, oracle and logs, pass the artifact to the evaluator:

```powershell
npm run eval:repo:validate -- --suite path/to/suite.json --trust-suite --repeat 3 --output .forge-agent/validation
npm run eval:repo -- --suite path/to/suite.json --model provider/model --workflow ablation --trust-suite --validation .forge-agent/validation/cohort-validation.json --repeat 3
```

The evaluator refuses a mismatched suite fingerprint. A task whose baseline or
reference validation is invalid is recorded as `validationSkipped` and
`infrastructureFailure`; it does not run setup, repository code, or a model
request. Skipped tasks remain in the report so the cohort size and environment
limitations are visible. Latency percentiles exclude skipped tasks. The gate
separates model behavior from a broken oracle or unavailable test environment;
it does not make the remaining tasks representative by itself.


`--budget path/to/limits.json` selects an explicit per-execution budget. Supply
all six `BudgetLimits` fields: `maxDurationMs`, `maxModelTurns`, `maxToolCalls`,
`maxTotalTokens`, `maxOutputTokens` and `maxCostUsd`; set `maxTotalTokens` to 0
to disable its cumulative request-token guard. Unknown or invalid fields are rejected before
tasks start. Reports and each execution record the effective limits. Token
totals still include cached input across turns for measurement, even when that
guard is disabled. Preserve failed baseline runs when comparing a larger budget. The cost
guard depends on configured prices and cannot enforce billing when prices are
unknown.

Execution requires an explicit `--model provider/model` and `--trust-suite`.
`--prepare` validates and prints metadata without cloning, setup, model calls or
oracle execution. `--config-home` chooses the source credentials; only model/auth
configuration is copied into a temporary home. Setup, project resources and
oracles run with the launching user's permissions. This is not a container or
hostile-code sandbox; use a restricted environment for untrusted suites.

Reports live in `.forge-agent/repository-evals/<timestamp>/`, or `--output`.
They include task/repository revisions, fingerprint, model, workflow, repeats,
environment, baseline failure, external result, workspace integrity, completion,
verification, false completions, infrastructure failures, latency percentiles,
tokens and cost. Repository results separate setup time from agent execution
time, and retain final snapshots and tracked diffs under `evidence/`. A fixture test checks that visible-test success with an external
oracle failure is recorded as false completion. Temporary worktrees/clones and
credentials are cleaned afterward; logs and reports remain and need review before
sharing. Oracle timeouts terminate the complete child-process tree before cleanup,
and the Windows evaluator waits for Pi's asynchronous tree termination before
removing the temporary worktree. A locked test runner is recorded as an
infrastructure failure rather than a model result; the report is still written
when cleanup itself fails.

## 中文说明

五个公开小任务的 smoke 验证链路，真实模型执行才测模型行为；两者不能合并宣传。
固定仓库评测使用临时 worktree（HTTPS 源使用独立 clone）、不可变 commit、外部 oracle、保护文件和已有脏内容，
同时核对验证门禁和宿主完成状态，并记录错误完成率。示例 suite 是可复现开发任务，
模板本身不等于模型成绩；已完成的实测与首批失败分析见本文开头链接。先执行 `--prepare` 并审阅仓库、命令与判题脚本；明确
`--trust-suite` 后才执行项目代码。运行、安装和 oracle 都不是 OS 沙箱。

真实运行可用 `--thinking medium` 固定推理强度，结果会保存实际生效的强度；小任务
可用 `--task <id>` 复现单项失败。隐藏断言、验证、工作区保护和宿主完成状态分别记录，
避免某项失败让其他指标被误标。最终会话与 tracked diff 留在本机 `evidence/` 中，
分享前需检查敏感输出。模型价格全为 0 时费用记作未知，不宣称免费。小任务 v4 已明确
非法重试次数回退到 3，禁止取整或夹紧；带歧义的旧题面结果单独保留。

## Production behavior calibration qualification

The [production calibration report](evaluations/behavior-production-2026-11-15.md) separates controlled fixed candidates, native Pi execution, real model diagnosis/review and an external post-decision oracle. Its first failure and protocol revision remain published; it does not replace the historical SWE-bench or ablation results.
