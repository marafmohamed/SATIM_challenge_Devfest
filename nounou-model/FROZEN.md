# Frozen jury version: `nounou-model-v2` (2026-12-11)

This is the model we hand to the jury. **Do not change these files.** New work (the wilaya map, etc.) goes on top of this model without retraining it.

| Model | File | Trees | Inputs |
|---|---|---|---|
| Count model v2 | `models/volume/lightgbm_volume_v2_deploy.txt` | 996 | 106 |
| 80% range | `models/volume/lightgbm_volume_v2_deploy_q10.txt`, `_q90.txt` | 600 each | 106 |
| Peak classifier v2 | `models/peaks/peak_models.joblib` | | 64, cutoff 0.3 at +1h / +24h / +168h |

Trained on Jan 2025 to Oct 31, 2026, to forecast November 2026.
Expected accuracy comes from the same recipe tested on October (see `README.md`): WAPE 8.83% / 9.16% / 9.53% and peak F1 .963 / .962 / .988 at +1h / +24h / +7 days.

The earlier tag `nounou-model-v1` is the same model plus the October test models.

## How to check that nothing changed

```bash
git checkout nounou-model-v2
cd nounou-model && shasum -a 256 -c FROZEN_SHA256.txt
```

Every line must say `OK`.
