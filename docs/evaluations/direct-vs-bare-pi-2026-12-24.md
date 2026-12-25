# Forge Direct vs Bare Pi Controlled Evaluation & Optimization (2026-12-24)

## 1. Purpose & Protocol

To separate Forge's host-layer value from the underlying Pi Coding Agent (`@earendil-works/pi-coding-agent`), we ran a controlled head-to-head comparison under identical budget, model, and official SWE-bench Lite Docker grading on **3 validated fresh unseen repositories** (baseline & gold reference verified `VALID` before any model calls; `psf__requests-2674` failed baseline/gold validation and was excluded with 0 model spend):

- **Instances**: `mwaskom__seaborn-3010`, `pylint-dev__pylint-7080`, `django__django-17087`
- **Model / API / Thinking**: `gpt-6.2-sol` · `openai-responses` · `medium`
- **Repetitions**: `repeat = 2` (6 runs per arm)
- **Control arm (`Forge without Direct extensions`, historical run arm id: `bare-pi`)**: `evaluation.barePi = true` — disables Forge's Direct extensions (`diagnoseEditedFile`, `DirectEvidenceGate`, `run_affected_tests`) while still running inside the same Forge Web host, protected-path checks, budgets, checkpoints, and official SWE-bench grading (not an independent standalone Pi SDK runner).

## 2. Iteration Timeline & Measured Results

### Round 1 (`cfea562`, initial `v0.3.0` + `bare-pi` harness)
- Runs: `Forge Direct` (`51538480359`) vs `bare-pi` (`51538485680`)
- Result: Both resolved **4/4** on `seaborn-3010` (2/2) and `django-17087` (2/2), `0` false completions, `0` `PASS_TO_PASS` regressions; both hit `infra: 2` on `pylint-7080` (`Protection baseline unavailable`).
- **3 real engineering bugs caught from trace inspection and fixed in `063fe73`**:
  1. `DirectEvidenceGate` (`src/task/direct-evidence.ts`) ignored passing `run_affected_tests` tool receipts, causing a redundant follow-up nudge on `seaborn-3010.r2` (+10 turns / +160K tokens).
  2. `auto-verify.ts` / `test-discovery.ts` ran `python -m pytest` on Django (`No module named pytest`) and hit the `6,000`-file walk cap; added `django-test` (`tests/runtests.py`), `unittest` fallback, `25,000`-file walk cap, and subsystem directory prioritization.
  3. `scripts/swebench-agent.mjs` failed protection baseline capture when a repository's `tests/` directory contained pre-existing Git-tracked fixture symlinks (`pylint`).

### Round 2 (`063fe73`, after the 3 bug fixes — 0 infra failures across all 6/6 runs)
- Runs: `Forge Direct` (`51545757817`) vs `bare-pi` (`51542306693`)
- All 3 bug fixes verified live (Django `runtests.py` passed on first call, `0` false nudges, `0` symlink baseline errors), **but trace inspection exposed a major cost regression**:
  - `Forge Direct` consumed **3,164,459 tokens (2.09×)** and **158.0s P50 (+65%)** vs `bare-pi` (**1,512,748 tokens**, **95.6s P50**) for the exact same **4/6** resolution rate.
  - Root cause: the always-on `forge_direct_discipline` system prompt induced 4–7 unnecessary `git log -p` / `git show` dumps per hard task, and exposing `run_affected_tests` by default caused the model to double-run tests after `bash` tests had already passed. Also spotted two small gaps: `unittest_*.py` files were invisible to `isTestFilePath`, and absolute `/testbed/...` edit paths were duplicated in `editedCodeFiles`.

### Round 3 (`a3a66a6`, after removing always-on Direct prompt/tool bloat)
- Changes: removed `forge_direct_discipline` prompt injection, made `run_affected_tests` opt-in (`enableAffectedTestsTool: false` by default) while keeping **zero-overhead deterministic guardrails** active (`diagnoseEditedFile`, `DirectEvidenceGate`, `discoverAffectedTests` + `buildAffectedTestCommand`, protected paths, budgets, checkpoints), added `unittest_*.py` discovery, and normalized absolute edit paths against `projectRoot`.
- Run: `Forge Direct` (`51550859557`)

## 3. Head-to-Head Summary Table (6/6 Zero-Infra Cohort)

| Arm | Commit | Run ID | Official Resolved | False Completion | `PASS_TO_PASS` Regressions | Infra Failures | Total Tokens | P50 Latency |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `Forge Direct` (before prompt cleanup) | `063fe73` | `51545757817` | 4 / 6 | 2 | 0 | 0 | 3,164,459 | 158.0 s |
| **`Forge Direct` (lean guardrails)** | **`a3a66a6`** | **`51550859557`** | **4 / 6** | **2** | **0** | **0** | **1,983,029 (−37.3%)** | **123.6 s (−21.8%)** |
| `bare-pi` (control) | `063fe73` | `51542306693` | 4 / 6 | 2 | 0 | 0 | 1,512,748 | 95.6 s |

### Per-Run Breakdown (`a3a66a6` Forge Direct vs `063fe73` bare-pi)

| Instance | Run | Forge Direct (`a3a66a6`) | bare-pi (`063fe73`) |
| --- | :---: | --- | --- |
| `mwaskom__seaborn-3010` | r1 | **PASS** · 140.3s · 201.8K tok · 15 turns · `passed_after_edit` | **PASS** · 121.6s · 205.0K tok · 16 turns |
| `mwaskom__seaborn-3010` | r2 | **PASS** · 70.7s · 157.7K tok · 12 turns · `passed_after_edit` | **PASS** · 67.4s · 155.0K tok · 12 turns |
| `django__django-17087` | r1 | **PASS** · 83.0s · 168.1K tok · 14 turns · `passed_after_edit` | **PASS** · 50.7s · 83.5K tok · 8 turns |
| `django__django-17087` | r2 | **PASS** · 107.0s · 247.6K tok · 18 turns · `passed_after_edit` | **PASS** · 71.9s · 156.1K tok · 13 turns |
| `pylint-dev__pylint-7080` | r1 | **FAIL** (false completion) · 151.1s · 606.7K tok · 26 turns · `passed_after_edit` | **FAIL** (false completion) · 119.3s · 235.0K tok · 16 turns |
| `pylint-dev__pylint-7080` | r2 | **FAIL** (false completion) · 190.7s · 601.2K tok · 27 turns · `passed_after_edit` | **FAIL** (false completion) · 195.4s · 678.2K tok · 28 turns |

## 4. Honest Engineering Conclusions

1. **Removing always-on prompt/tool overhead delivered immediate, verified savings**: `Forge Direct` dropped **−37.3% total request tokens** (`3.16M → 1.98M`, with 77.5% of the savings coming from `pylint-7080`) and **−21.8% P50 latency** (`158.0s → 123.6s`, even-sample median of middle two values). Relative to the disabled-Direct-extension control (`1.51M`), `a3a66a6` still used `+470,281` request tokens (`+31.1%`, of which `449,944` / `95.7%` were cache reads; provider pricing unknown), so Direct is described as *no always-on discipline prompt; nudges only on missing/failing evidence* rather than strictly zero-cost.
2. **No raw resolve-rate lift over the control arm on this 3-repo cohort**: Both arms resolved **4/6 (66.7%)** and both missed `pylint-dev__pylint-7080` (2/2) because the model did not reproduce the exact `--recursive=y .` current-directory `./` prefix interaction with `ignore-paths` (`tests/test_self.py::TestRunTC::test_ignore_path_recursive_current_dir`). Note that `a3a66a6` had `0` Direct nudges and `0` edit-time diagnostics triggered across these 6 runs, and all 10 Django patches across rounds had identical SHA-256 digests.
3. **Product boundary**: Forge Agent's proven value is **host-level execution governance and fail-closed safety** (edit-time syntax checks, post-edit test evidence gating, protected test baselines, five-axis budget limits, resumable checkpoints, optional Docker container sandbox), not a claim of higher base-model bug-fixing accuracy.
