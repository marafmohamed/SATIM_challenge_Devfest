# Our models vs Mohamed Islam's (`feat/hourly-model`, commit a826943)

Both were scored on **the same October 2026 rows** (18,481 / 17,916 / 14,316 at +1h / +24h / +168h),
per target hour, against the official peak labels (`peak_labels_train.csv`).

| | Ours | Mohamed's |
|---|---|---|
| Count model | LightGBM v2 (Tweedie), trained through Aug | log seasonal AR + event effects (1h, 24h); per-bank LightGBM (168h); fit through Sep |
| Peak model | LightGBM classifier on official labels, cutoff 0.3 | forecast > 1.30 × the series' mean |

| October | Ours | Mohamed's | 50/50 blend |
|---|---|---|---|
| Count error +1h (WAPE) | 8.83% | **8.50%** | **8.02%** |
| Count error +24h | **9.16%** | 10.59% | 9.23% |
| Count error +7 days | **9.53%** | 14.38% | — |
| Peak F1 +1h / +24h / +7d | **.963 / .962 / .988** | .246 / .251 / .274 | — |
| False alerts +24h | **153** | 6,069 | — |
| Missed peak hours +24h | **33** | 1,189 | — |

- His rule scores only F1 .26–.29 **even with perfect counts**. It alerts on 39% of normal hours,
  because 1.30 × a 24-hour mean is exceeded by any busy daytime hour.
- The blend at +1h also wins in September (8.19% vs ours 9.31%, his 8.67%), so it is not luck.

Files: `compare_mohamed.py` (runs both on October), `score_mohamed.py` (metrics),
`blend_check.py` (September + October blend), `october_side_by_side.parquet` (every row).
Re-run: clone his branch, run `scripts/prepare_hourly.py` and `scripts/selected_forecasters.py train`,
then `python compare_mohamed.py <repo> <this project> <out dir>`.
