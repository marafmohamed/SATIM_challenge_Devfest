# services/ml — SATIM Forecasting Engine (`nounou-jury-v2` + Mohamed Lead-1 Hybrid)

FastAPI inference service serving the frozen `nounou-jury-v2` LightGBM model bundle (source tag `nounou-jury-v2`, commit `c437924`) as the base, with Mohamed's plain seasonal log-AR + lead-1 event adjustment (`satim-2026-11-01-v1-rebuilt`, rebuilt from `feat/hourly-model` @ `a826943`) for the first forecast bucket (`lead_hour == 1`) behind `ML_HYBRID_LEAD1_ENABLED`.

## Hybrid Model Composition
- **Lead 1 count & 80% range (`services/ml/mohamed_model/`):** Mohamed's plain seasonal log-AR (`forecast_models.json`) + lead-1 event adjustment (`event_effects.json`, falls back to plain AR if no effect matches) + calibrated **80%** first-hour uncertainty range (`calibration_80.json`, honest unseen October holdout coverage: **80.27%**, matched October backtest WAPE: **8.50%** — backtest metric, not live deployed hybrid). Verified at startup against `golden_cases.json` and SHA-256 `MANIFEST.json`.
- **Leads 2–168 count & 80% range (`services/ml/nounou_model/`):** Nounou's 106-feature LightGBM Tweedie point model + conformal 80% quantiles (`deploy.json`).
- **Peak classifier (all hours 1–168):** Nounou's 64-feature LightGBM peak classifier at fixed threshold `0.30` with grouped TreeSHAP `peak_drivers`.
- **Shared curve & counterfactual consistency:** Because `apps/api` persists one hourly run (`1..168h`) read by the 1h, 24h, and 7d views, all views agree on bucket 1, and both sides of every with-event/without-event comparison use the exact same model and issue time.
- **Feature switch:** Set `ML_HYBRID_LEAD1_ENABLED=false` to serve pure `nounou-jury-v2` across all 168 hours; set `ML_HYBRID_LEAD1_ENABLED=true` (default in Compose once verified) to serve `nounou-jury-v2+satim-2026-11-01-v1-rebuilt`.

## Integrity
- Do not edit files under `services/ml/nounou_model/` (verified against `FROZEN_SHA256.txt`) or `services/ml/mohamed_model/` (verified against `MANIFEST.json` + `golden_cases.json` on startup).
- Historical inputs: Mounts `student_pack_devFest` read-only (`STUDENT_PACK_DIR`) for historical lags and pattern stats; live forecast-window events come from each `POST /predict` request's `eligible_events`.

## Endpoints (Section 6 of `docs/API_CONTRACT.md`)
- `GET /health` — Readiness, both model versions, golden-case verification summary, and `hybridLead1Status`.
- `POST /predict` — Accepts `{ bank_id, channel, issued_at, forecast_start, horizon_hours, eligible_events }` and returns `{ model_version, models, forecasts: [...] }`.
- `GET /metrics` — Held-out October 2026 metrics for both models (labeling `8.50%` explicitly as matched October backtest WAPE).

## Run with Docker Compose
```bash
docker compose --profile ml up -d --build ml
```
Then set `ML_ENGINE_MODE=http` and `ML_SERVICE_URL=http://localhost:8000` (or `http://ml:8000` inside Compose) on `apps/api`.
