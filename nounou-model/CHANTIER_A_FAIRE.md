# Chantier à faire plus tard: retrain with the extra data

**Status (2026-12-11):** the data is generated. **No retraining has been done.** The models in use are unchanged:
`retraining_results/volume_v2/deploy/` and `retraining_results/peaks_v2/peak_models.joblib`.

## Done

| Step | Output |
|---|---|
| 7 new "running hot / cold" inputs (nowcast) | `prepare_volume_extra_features.py` → `retraining_data/volume_extra_features.parquet` (63 inputs, was 56) |
| Extra training rows, 2 copies (seeds 1000, 1001) | `retraining_data/augmented/copy_0/`, `copy_1/` (144,402 + 144,164 rows, about +8%) |
| Each copy contains | 200 spikes (2–4h, ×1.6–3.4), 200 outages (2–4h, ×0.05–0.5), 60 night maintenances (ECOMMERCE/GAB/MOBILE only), 258 real event windows with their extra volume scaled ×0.5–2.0 |
| Leak check | extra rows only target hours up to 2026-08-30 (September and October untouched) |
| Training script ready | `train_volume_v2.py explore --compare` and `--augment` (written, syntax-checked, **never run**) |

The new inputs are: `nowcast_last_hour_vs_12w`, `nowcast_run_high_h`, `nowcast_run_low_h`,
`event_running_ratio`, `event_running_hours`, `median_4w_x_last1h`, `median_12w_x_event_running`.

The current models still work: they read their inputs by name and ignore the 7 new columns.

## To do (in this order)

1. **A/B/C test** (about 15–25 min, 8 threads):
   ```bash
   export DYLD_FALLBACK_LIBRARY_PATH=$PWD/.venv-retraining/libomp
   .venv-retraining/bin/python train_volume_v2.py explore --compare \
     --augment retraining_data/augmented/copy_0 retraining_data/augmented/copy_1 \
     --origin-stride 4 --threads 8
   ```
   A = old inputs, B = + new inputs, C = + new inputs + extra rows.
   Each is scored on real September and on the synthetic December traps.
   Results go to `retraining_results/volume_v2/compare_stride4.json` and `PROGRESS.md`.
2. **Keep a change only if real September does not get worse.** The December traps are a bonus, not the target.
3. Run `final` and then `deploy` with the winning setup (add `--augment …` if C wins).
   Check October against v2: 8.83 / 9.16 / 9.53%.
4. Re-run `december_test.py predict` and `december_test_report.py`.
   Compare with the old traps result: spike 0/3 alerts, outage forecast 66 vs 11 actual, ticketing count 888 vs 1,405.
5. Optional:
   - add the nowcast inputs to the peak classifier (`train_peaks_v2.py`);
   - add a backend rule "running X% above usual right now" for spikes already in progress.
6. **From the Mohamed comparison** (`retraining_results/comparison_mohamed/README.md`): average his AR with
   our model at **+1h only**. It wins in both months:

   | Month | Blend | Ours | His AR |
   |---|---|---|---|
   | September | 8.19% | 9.31% | 8.67% |
   | October | 8.02% | 8.83% | 8.50% |

   To build it, port `fit_log_ar` / `predict_log_ar` (about 50 lines) into our backend.

## Known limits

- Night maintenance cannot be injected on GUICHET and TPE (normal < 20 at night). The generator caps its attempts at 3,000 per kind. Before that cap, it looped forever.
- The synthetic December test has a noise floor of about 19% for copy-last-week, so compare models against each other, not against real months.
