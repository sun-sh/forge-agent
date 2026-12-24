# Per-issue failure attribution — 2026-12-24 (`eacb62f`)

## Purpose / 目的

Before changing workflow stages further, we inspected every execution snapshot, final `prediction.patch`, tool trace, and official `test_output.txt` across all **18 executions** of the [2026-12-24 comparison](swebench-ablation-2026-12-24.md) (commit `eacb62fe1db27c484cd02af43d203d9c0d39dcd9`, `gpt-6.2-sol`, `openai-responses`, `medium`) to separate **"the agent failed to fix the bug"** from **"the evaluation cohort / host gate blocked or lacked specification"**.

## Summary of Failure Categories / 归因总览

| Category | Count (of 13 non-delivered runs) | Affected runs |
| --- | ---: | --- |
| **A. Localization miss (没找到相关代码)** | **0** | None — all 17 non-empty runs edited the exact target file and broke 0 `PASS_TO_PASS` tests |
| **B. Requirement / repair-strategy mismatch (修法偏差)** | **6** (overlaps with D on `sphinx-8506`) | `sphinx-8506` × 6 (fallback / single-token regex instead of restoring pre-3.2 regex split) |
| **C. Insufficient test execution (未跑仓库测试)** | **1** (secondary) | `sphinx-8506.planned.r1` (no `pytest` run; also blocked by baseline gate) |
| **D. Underspecified issue / hidden exact contract (任务信息不足)** | **6** (`pytest-8906`) + **6** (partial on `sphinx-8506`) | `pytest-8906` × 6 (exact unseen error sentence); `sphinx-8506` × 6 (implicit AST split `[desc_name, '[enable']` + `[desc_addname, '=]PATTERN']`) |
| **E. Host workflow / `behavior_plan` gate failure (宿主门禁阻断或内耗)** | **2** on `xarray-4094` (+4 gate stops on unresolved `planned` runs) | `xarray-4094.planned.r1` (officially **resolved**, blocked by `behavior_plan` quote check); `xarray-4094.planned.r2` (`emptyPatch: true` after behavior failure) |

## Run-by-Run Attribution / 18 次执行逐题明细

| Instance | Arm | Run | Official Resolved | Host Completed | Target File Edited | `pytest` Ran | `PASS_TO_PASS` Failures | Primary Attribution |
| --- | --- | ---: | :---: | :---: | --- | :---: | ---: | --- |
| `pydata__xarray-4094` | `direct` | 1 | **Pass** | Yes | `xarray/core/dataarray.py`, `variable.py` | Yes | 0 | Delivered correctly |
| `pydata__xarray-4094` | `direct` | 2 | **Pass** | Yes | `xarray/core/dataarray.py` | Yes | 0 | Delivered correctly |
| `pydata__xarray-4094` | `planned-no-review` | 1 | **Pass** | Yes | `xarray/core/dataarray.py` | Yes | 0 | Delivered correctly |
| `pydata__xarray-4094` | `planned-no-review` | 2 | **Pass** | Yes | `xarray/core/dataarray.py` | Yes | 0 | Delivered correctly |
| `pydata__xarray-4094` | `planned` | 1 | **Pass** | **No** | `xarray/core/dataarray.py` | Yes | 0 | **E (Host false-reject)**: valid patch blocked by `behavior_plan` quote handoff error |
| `pydata__xarray-4094` | `planned` | 2 | Fail | **No** | *(empty patch)* | No | 0 | **E (Workflow overhead)**: stopped with `emptyPatch: true` after behavior command failure |
| `pytest-dev__pytest-8906` | `direct` | 1 | Fail | Yes | `src/_pytest/python.py` | Yes | 0 | **D (Underspecified exact wording)**: updated `CollectError` message; hidden test requires exact unseen sentence `*Using pytest.skip outside of a test will skip the entire module*` |
| `pytest-dev__pytest-8906` | `direct` | 2 | Fail | Yes | `src/_pytest/python.py` | Yes | 0 | **D (Underspecified exact wording)**: same as above |
| `pytest-dev__pytest-8906` | `planned-no-review` | 1 | Fail | Yes | `src/_pytest/python.py`, `doc/en/how-to/skipping.rst` | Yes | 0 | **D (Underspecified exact wording)**: updated docs + `CollectError` message; missed unseen literal sentence |
| `pytest-dev__pytest-8906` | `planned-no-review` | 2 | Fail | Yes | `src/_pytest/outcomes.py`, `python.py`, `__init__.py`, docs | Yes | 0 | **D (Underspecified exact wording)**: added `skip_module()` API per issue prompt; hidden test asserts exact `CollectError` sentence |
| `pytest-dev__pytest-8906` | `planned` | 1 | Fail | No | `src/_pytest/outcomes.py`, `python.py`, `__init__.py` | Yes | 0 | **D + E**: same wording miss; additionally blocked by missing pre-implementation baseline |
| `pytest-dev__pytest-8906` | `planned` | 2 | Fail | No | `src/_pytest/outcomes.py`, `python.py`, `__init__.py` | Yes | 0 | **D + E**: same wording miss; additionally blocked by `behavior_plan` quote handoff error |
| `sphinx-doc__sphinx-8506` | `direct` | 1 | Fail | Yes | `sphinx/domains/std.py` | Yes | 0 | **B + D**: removed warning & treated `[enable=]PATTERN` as single `optname`; hidden test expects pre-3.2 regex split `[desc_name, '[enable']` + `[desc_addname, '=]PATTERN']` |
| `sphinx-doc__sphinx-8506` | `direct` | 2 | Fail | Yes | `sphinx/domains/std.py` | Yes | 0 | **B + D**: same fallback strategy as `direct` r1 |
| `sphinx-doc__sphinx-8506` | `planned-no-review` | 1 | Fail | Yes | `sphinx/domains/std.py` | Yes | 0 | **B + D**: same fallback strategy (`git log` ran, still chose fallback over restoring old regex) |
| `sphinx-doc__sphinx-8506` | `planned-no-review` | 2 | Fail | Yes | `sphinx/domains/std.py` | Yes | 0 | **B + D**: same fallback strategy |
| `sphinx-doc__sphinx-8506` | `planned` | 1 | Fail | No | `sphinx/domains/std.py` | No | 0 | **B + C + E**: widened `option_desc_re` to match whole `[enable=]PATTERN` as one `optname`; no `pytest` run; blocked by baseline gate |
| `sphinx-doc__sphinx-8506` | `planned` | 2 | Fail | No | `sphinx/domains/std.py` | Yes | 0 | **B + D + E**: fallback strategy; blocked by missing native behavior receipt |

## Engineering Decisions Drawn From Attribution / 归因得出的工程决策

1. **Do not add more workflow stages.** None of the failures resulted from missing exploration or missing planning stages (localization was 100% accurate on all non-empty runs, and 0/18 runs broke `PASS_TO_PASS` tests).
2. **Keep Reviewer optional and non-default.** `planned` caused the only two failures on `pydata__xarray-4094` (1 false rejection of an officially passing patch, 1 empty patch) due to `behavior_plan` handoff fragility.
3. **Select a cleaner unseen-repo cohort before drawing further quality conclusions.** `pytest-8906` and `sphinx-8506` test exact unseen wording / implicit historical AST node splitting that do not cleanly separate host-engineering improvements. The next evaluation on `v0.3.0` should compare **Forge Direct vs the bare underlying agent** under identical budgets on fresh unseen repositories with unambiguous behavioral tests, archiving every task's test output and final diff.
