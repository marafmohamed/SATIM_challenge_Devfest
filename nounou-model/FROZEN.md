# Frozen jury version: `nounou-jury-v1` (2026-12-11)

This is the version of the models we present to the jury. **Do not change these files.** New work (the wilaya map, etc.) goes on top of these models without retraining them.

## What is frozen

| Model | File | Trees | Inputs | Use |
|---|---|---|---|---|
| Count model v2, deploy | `models/volume_deploy/lightgbm_volume_v2_deploy.txt` | 996 | 106 | November forecasts (trained through 2026-10-31) |
| 80% range, deploy | `models/volume_deploy/lightgbm_volume_v2_deploy_q10.txt`, `_q90.txt` | 600 each | 106 | Lower and upper bounds |
| Count model v2, eval | `models/volume_eval/lightgbm_volume_v2_seed42.txt` (+ `q10`, `q90`) | 911 | 106 | Scoring on September / October (trained through 2026-08-31) |
| Peak classifier v2, deploy | `models/peaks/peak_models.joblib` | | 64 | November alerts, cutoff 0.3 at +1h / +24h / +168h |
| Peak classifier v2, eval | `models/peaks/peak_models_eval_test.joblib` | | 64 | Scoring on October |

## Results shown to the jury (October 2026, eval models, official labels)

| Lead | Count error (WAPE) | Peak F1 |
|---|---|---|
| +1 h | 8.83% | .963 |
| +24 h | 9.16% | .962 |
| +7 days | 9.53% | .988 |

Same-hour-last-week baseline: about 16.6% WAPE. Details in `results/`.

## How to check that nothing changed

```bash
git checkout nounou-jury-v1
cd nounou-model && shasum -a 256 -c FROZEN_SHA256.txt
```

Every line must say `OK`. The list covers every model, script, result and comparison file in this folder.
