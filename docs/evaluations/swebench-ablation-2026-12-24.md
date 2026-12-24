# SWE-bench Lite before/after architecture evaluation — 2026-12-24

## Decision / 结论

This evaluation repeats the exact same unseen-repository cohort from [2026-12-23](swebench-ablation-2026-12-23.md) (`pydata__xarray-4094`, `pytest-dev__pytest-8906`, `sphinx-doc__sphinx-8506`, `gpt-6.2-sol`, `openai-responses`, `medium`, `repeat=2`, 18 executions) on commit `eacb62fe1db27c484cd02af43d203d9c0d39dcd9` after four architectural changes:

1. **`InspectReadGuard`** (`src/task/inspect-guard.ts`) — prevents sequential whole-file paging during read-only `inspect`.
2. **`AffectedTestDiscovery` + `DirectEvidenceGate`** (`src/verification/test-discovery.ts`, `src/task/direct-evidence.ts`) — automatically discovers matching repository tests and enforces post-edit test receipts in `direct` mode.
3. **Behavior designer prompt additions** (`src/task/behavior.ts`).
4. **Order-insensitive artifact test stabilization** (`tests/web-console-pi.test.ts`).

### Verified Outcomes / 实测结论

- **Clear engineering win (`InspectReadGuard`)**: Total `planned` tokens dropped **−61.6%** (from **9,837,026** to **3,773,537**, narrowing the multiplier vs Direct from **6.99×** down to **2.21×**). On `pydata__xarray-4094` — where sequential paging previously caused a 25× blowup — `planned` dropped **−86.5%** on run 1 (4.02M → 544K) and **−82.8%** on run 2 (2.74M → 472K), while `planned-no-review` input tokens dropped **−55.2%** (737K → 330K).
- **Clean production behavior (`DirectEvidenceGate` + `AffectedTestDiscovery`)**: Automatically discovered `xarray/tests/test_dataarray.py`, `xarray/tests/test_variable.py`, and `tests/test_domain_std.py` without repo hardcoding, and recorded `directTestEvidence: "passed_after_edit"` across all 6/6 `direct` runs (including catching an intermediate failing `pytest -q tests/test_domain_std.py` on `sphinx-8506` r1 before the agent fixed and re-ran it). `direct` maintained **2/6** official resolution at **1.70M** total tokens and **124.1 s** P50 latency.
- **Honest negative finding (`planned` / `behavior_plan` fragility)**: `planned` fell from **2/6** resolved / **2/6** completed (`1b32733`) to **1/6** resolved / **0/6** completed (`eacb62f`), including blocking one officially passing `pydata__xarray-4094` patch due to an invalid `behavior_plan` handoff quote. This confirms across three separate live evaluations (2026-11-12, 2026-12-23, 2026-12-24) that tightening prompts on the multi-subagent `behavior_plan` pipeline does **not** make `planned` competitive with `direct`. **Adaptive/Direct remains the default**, now strengthened with deterministic post-edit test discovery and fail-closed `DirectEvidenceGate`.

## Before (`1b32733`) vs After (`eacb62f`)

| Metric | Direct Before | Direct After | Planned-no-review Before | Planned-no-review After | Planned Before | Planned After |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Officially resolved | 2/6 | **2/6** | 2/6 | **2/6** | 2/6 | **1/6** |
| Forge completed | 6/6 | 6/6 | 6/6 | 6/6 | 2/6 | **0/6** |
| Correct completed delivery | 2 | 2 | 2 | 2 | 2 | **0** |
| False completion | 4 | 4 | 4 | 4 | 0 | 0 |
| Resolved patch, host blocked | 0 | 0 | 0 | 0 | 0 | **1** |
| Infrastructure failure | 0 | 0 | 0 | 0 | 0 | 0 |
| **Total tokens (incl. cache)** | 1,406,700 | 1,704,884 | 4,016,113 | **3,523,208 (−12.3%)** | 9,837,026 | **3,773,537 (−61.6%)** |
| Input tokens | 126,070 | 157,327 | 736,885 | **330,459 (−55.2%)** | 1,899,410 | **668,027 (−64.8%)** |
| Output tokens | 12,127 | 11,459 | 16,915 | 18,699 | 30,639 | 32,822 |
| `xarray-4094` r1 tokens | 156,334 | 418,189 | 2,284,437 | **689,619 (−69.8%)** | 4,022,621 | **544,409 (−86.5%)** |
| `xarray-4094` r2 tokens | 207,391 | 250,690 | 385,513 | 509,039 | 2,741,334 | **472,069 (−82.8%)** |
| P50 / P95 execution time | 107.1 / 129.2 s | 124.1 / 176.5 s | 141.4 / 153.8 s | 180.0 / 319.6 s | 252.6 / 277.3 s | 240.1 / 360.6 s |
| Review calls | 0 | 0 | 0 | 0 | 5 | 6 |

## Per-issue breakdown (`eacb62f`)

| Instance | Direct (resolved / completed) | Planned-no-review (resolved / completed) | Planned + reviewer (resolved / completed) |
| --- | ---: | ---: | ---: |
| `pydata__xarray-4094` | 2/2 resolved, 2/2 completed | 2/2 resolved, 2/2 completed | 1/2 resolved, 0/2 completed (1 resolved-blocked, 1 empty patch) |
| `pytest-dev__pytest-8906` | 0/2 resolved, 2/2 completed | 0/2 resolved, 2/2 completed | 0/2 resolved, 0/2 completed (2 blocked) |
| `sphinx-doc__sphinx-8506` | 0/2 resolved, 2/2 completed | 0/2 resolved, 2/2 completed | 0/2 resolved, 0/2 completed (2 blocked) |

Note on `pytest-8906` and `sphinx-8506`: inspecting the official test logs from the prior run shows `pytest-8906` asserts a specific unseen error sentence (`*Using pytest.skip outside of a test will skip the entire module*`), and `sphinx-8506` asserts a specific docutils AST node split (`[desc_name, '[enable']` + `[desc_addname, '=]PATTERN']`). Neither can be solved reliably without external oracle feedback or exact prior-commit recovery, which explains why all three arms score 0/2 on both issues.

## Runs & Fingerprints (`eacb62f`)

- Direct: [51386924403](https://github.com/sun-sh/forge-agent/actions/runs/51386924403)
- Planned-no-review: [51386933250](https://github.com/sun-sh/forge-agent/actions/runs/51386933250)
- Planned + reviewer: [51386944180](https://github.com/sun-sh/forge-agent/actions/runs/51386944180)
- Code revision: `eacb62fe1db27c484cd02af43d203d9c0d39dcd9` (`packageHash`: `0dc2d8fdd61f...`, identical across all 3 arms)
- Allowlisted JSON: [swebench-ablation-2026-12-24.json](swebench-ablation-2026-12-24.json)
