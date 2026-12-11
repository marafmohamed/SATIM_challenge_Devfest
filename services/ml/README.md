# services/ml — Forecasting Engine (Starter Stub)

Flexible Python service for synthetic payment volume generation and forecasting.
Designed to run either **locally** (standalone or via Docker) or **remotely on AI Grid**, behind the `ML_SERVICE_URL` boundary consumed by `apps/api`.

## Contract (Section 6 of `docs/API_CONTRACT.md`)

- `GET /health` — Service readiness check
- `POST /predict` — Accepts `{ horizon, bankId?, channel?, events }` and returns a forecast time series with uncertainty bounds (`lowerBound`, `upperBound`), `isPeak` flags, and summary stats.
- `GET /metrics` — Returns model vs. baseline evaluation metrics (`mape`, `baselineMape`, `peakDetectionRate`, `falseAlarmRate`).

## Local Setup

```bash
cd services/ml
python -m venv .venv
# Windows (PowerShell):
.venv\Scripts\Activate.ps1
# macOS / Linux:
# source .venv/bin/activate

pip install -r requirements.txt
uvicorn app:app --host 0.0.0.0 --port 8000 --reload
```

## AI Grid / Remote Deployment

Deploy this service (or replace `app.py` with the full synthetic generator + forecasting pipeline) on AI Grid and point `apps/api` to it via:

```env
ML_SERVICE_URL=https://<your-ai-grid-endpoint>
```

Keep all datasets strictly synthetic and aggregated (never store cardholder IDs or individual transaction records).
