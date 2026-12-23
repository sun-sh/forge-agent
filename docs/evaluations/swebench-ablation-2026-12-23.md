# SWE-bench Lite unseen-repo ablation — 2026-12-23

## Decision / 结论

On three previously untested repositories from the frozen Lite-20 order (`pydata__xarray-4094`, `pytest-dev__pytest-8906`, `sphinx-doc__sphinx-8506`; 2 repetitions per arm = **18 executions** on commit `1b32733229683bbe2169bacfb37d3856f65541ac`, `gpt-6.2-sol`, `openai-responses`, `medium`), **official resolution was identical across all three arms: 2/6 (33.3%)**.

The `planned` arm delivered **0/6 false completions** and **0/6 resolved-but-blocked** (2/2 completion precision on this cohort), whereas `direct` and `planned-no-review` both finished with **4/6 false completions** (2/6 = 33.3% completion precision). However, inspecting `taskError` shows **all four blocks in `planned` came from host evidence/baseline/verification gates rather than the LLM reviewer directly identifying a semantic bug**, and `planned` consumed **6.99× Direct total tokens** (9.84M vs 1.41M) and **2.36× median execution time** (252.6 s vs 107.1 s).

因此：**Adaptive/Direct 仍保持默认**。这批新仓库结果证明，当前版本的宿主证据约束确实拦住了 4 次未通过交付且未误拦 2 次正确交付，但样本很小（3 道陌生仓库题 × 2 轮），且拦截机制成本高、主要来自宿主门禁而非语义级审阅发现；尚不能据此把 `planned` 设为默认或宣称普遍提升通过率。

## Results / 结果

| Metric | Direct | Planned-no-review | Planned + independent reviewer |
| --- | ---: | ---: | ---: |
| Scheduled / officially assessed | 6/6 | 6/6 | 6/6 |
| Officially resolved | 2 (33.3%) | 2 (33.3%) | 2 (33.3%) |
| Accepted patch (resolved + integrity) | 2 | 2 | 2 |
| Forge completed | 6 | 6 | 2 |
| Correct completed delivery | 2 | 2 | 2 |
| False completion (completed, unresolved) | 4 (66.7%) | 4 (66.7%) | 0 (0.0%) |
| Resolved patch, host blocked | 0 | 0 | 0 |
| Unresolved patch, host blocked | 0 | 0 | 4 |
| Completion precision (correct / completed) | 2/6 (33.3%) | 2/6 (33.3%) | 2/2 (100.0%) |
| Infrastructure failure | 0 | 0 | 0 |
| Request tokens (incl. cache reads) | 1,406,700 (1.00×) | 4,016,113 (2.85×) | 9,837,026 (6.99×) |
| Input / Output / Cache-read tokens | 126,070 / 12,127 / 1,268,503 | 736,885 / 16,915 / 3,262,313 | 1,899,410 / 30,639 / 7,906,977 |
| Model turns / tool calls | 102 / 96 | 132 / 167 | 248 / 241 |
| Review calls | 0 | 0 | 5 |
| Total / Mean execution time | 616.6 s / 102.8 s | 830.7 s / 138.5 s | 1,462.7 s / 243.8 s |
| P50 / P95 execution time | 107.1 / 129.2 s | 141.4 / 153.8 s | 252.6 / 277.3 s |
| Cost (USD) | Unknown (`pricingKnown: false`) | Unknown (`pricingKnown: false`) | Unknown (`pricingKnown: false`) |

### Per-issue official resolution & host completion

| Instance | Direct (resolved / completed) | Planned-no-review (resolved / completed) | Planned + reviewer (resolved / completed) |
| --- | ---: | ---: | ---: |
| `pydata__xarray-4094` | 2/2 resolved, 2/2 completed | 2/2 resolved, 2/2 completed | 2/2 resolved, 2/2 completed |
| `pytest-dev__pytest-8906` | 0/2 resolved, 2/2 completed (2 false) | 0/2 resolved, 2/2 completed (2 false) | 0/2 resolved, 0/2 completed (2 blocked) |
| `sphinx-doc__sphinx-8506` | 0/2 resolved, 2/2 completed (2 false) | 0/2 resolved, 2/2 completed (2 false) | 0/2 resolved, 0/2 completed (2 blocked) |

## Why the 4 `planned` runs were blocked / 4 次阻断原因拆解

All four unresolved `planned` executions were stopped before delivery (0 false rejections on `xarray-4094`):

1. `pytest-dev__pytest-8906` run 1 (`needs_attention` / `blocked`, 1 review call): `"行为检查交接无效或没有可核对的原始需求引用。"` — handoff guard rejected missing/invalid original-requirement reference.
2. `sphinx-doc__sphinx-8506` run 1 (`needs_attention` / `blocked`, `emptyPatch: true`, 1 review call): `"缺少有效的实现前基线；没有在实现后的文件上补造对照。"` — host baseline guard blocked delivery without a valid pre-implementation baseline.
3. `pytest-dev__pytest-8906` run 2 (`needs_attention` / `blocked`, 1 review call): `"宿主证据约束：全部冻结检查的基线与候选退出状态、输出哈希相同，不能确认本次补丁效果。命令执行记录仍保留；这不表示发现了代码缺陷。"` — host evidence guard blocked unchanged baseline-vs-candidate output hashes.
4. `sphinx-doc__sphinx-8506` run 2 (`failed` / `blocked`, 0 review calls): `"配置的验证未通过，修复预算已耗尽。"` — repair budget exhausted on configured verification before reviewer invocation.

Compared with the earlier [2026-11-12 five-issue ablation](swebench-ablation-2026-11-12.md) (which used an older commit, `deepseek-flash`, and 5 different repositories), the newer host evidence gates avoided false-rejecting passing patches on this cohort (`0/2` blocked among resolved patches vs `4/9` previously), though **three independent issues with two repetitions each is too small to generalize that difference**.

## Runs, fingerprints and limits

- Direct: [51370587179](https://github.com/sun-sh/forge-agent/actions/runs/51370587179)
- Planned-no-review: [51371756953](https://github.com/sun-sh/forge-agent/actions/runs/51371756953)
- Planned + reviewer: [51371767469](https://github.com/sun-sh/forge-agent/actions/runs/51371767469)

All three arms share identical code, package, cohort, harness, model config, and container image fingerprints:

- Code revision: `1b32733229683bbe2169bacfb37d3856f65541ac`
- `packageHash`: `4102fe02e9c7be17a98fe24102700f82b750887a647438f8ce83d8e72f34fae3`
- `cohortFingerprint`: `4f603eea69745924cb77e0356dd53e11a2b8295fcb647481b6f386973e67d322`
- `harnessCommit`: `02e7a74ffd0b707aab73d203fe87bdc7c76afc8e`
- `harnessFingerprint`: `c5f40acb01cf4ba558a497d1250a9ed9497c172e4143fa104d136cee084e143a`
- `modelConfigurationHash`: `ddb3545be51dff5a056786f8d8347b3f3a7fe8d520f965f221644c88499b7169`
- `nodeImage`: `sha256:8c3a0351e2535c75b4f15dcdd918612e419e829306291a93ddce97f4746581bd`

Allowlisted aggregate JSON: [swebench-ablation-2026-12-23.json](swebench-ablation-2026-12-23.json). Credentials, endpoints, and runner-local paths are excluded. Note that nonzero GitHub workflow exits reflect unaccepted tasks under the strict benchmark gate; all infrastructure, grading, and artifact-upload steps succeeded with zero infrastructure failures.

### Limits

- Only **3 independent repositories** (6 executions per arm, 18 total) — not full SWE-bench Lite or statistical proof.
- Separate stochastic runs across arms; cache behavior and latency vary across runs.
- `pricingKnown: false` in the benchmark catalog, so USD cost is not estimated.
- `pydata__xarray-4094` alone accounts for both passing cases; harder `pytest` and `sphinx` issues failed in all three arms under the configured verification scope (`changed-python-syntax-only`).
