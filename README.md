# SATIM Transaction Forecast

**DevFest Algiers 2026 · Challenge 04 · SATIM FinTech track**

SATIM Forecast gives payment operators and member banks a shared view of expected transaction volumes, upcoming events, and peak alerts. The prototype uses aggregate synthetic data and supports French and English.

[Live demo](https://satim-forecast.duckdns.org) · [Download the production build ZIP](./SATIM_Transaction_Forecast_Build.zip?raw=true) · [Challenge brief](./docs/Transaction_Forecast_DevFest_Alger_2026.pdf)

## Run the demo locally

1. Download and extract the build ZIP, or clone this repository to build from source.
2. Extract the official challenge pack into `student_pack_devFest/` next to `docker-compose.yml`. Obtain the pack from the organizers.
3. Start the stack with Docker Compose. The first start installs dependencies, loads the models, and seeds PostgreSQL.

   ```sh
   docker compose -f docker-compose.yml -f deploy/compose.jury.yml up --build --wait
   ```

4. Open [http://localhost:3000](http://localhost:3000). Use the shortcuts on the login page, or sign in with a demo account.

| Workspace | Email | Demo password |
| --- | --- | --- |
| SATIM administrator | `admin@admin.com` | `admin` |
| Bank A administrator | `bank1@bank1.com` | `bank1` |
| Bank B administrator | `bank2@bank2.com` | `bank2` |

The ZIP includes precompiled web and API output, model artifacts, and startup files. Docker installs the dependencies for the host. The same command builds the web and API when run from a clone. Set `JURY_HTTP_PORT` if port 3000 is occupied.

AI assistance is optional. Copy `.env.example` to `.env`, set `AI_ASSISTANT_ENABLED=true` and `AI_AGENT_ENABLED=true`, and supply an `AIGRID_API_KEY`. Set `GROQ_API_KEY` to enable voice input.

## What to try

- **Forecasts** show 1-hour, 24-hour, and 7-day volumes, with 80% prediction intervals, expected peaks, and the drivers behind them.
- **Events** lets banks keep a declaration private or submit it for SATIM approval. Timing Check compares the proposed window with nearby alternatives.
- **Alerts** shows the channel, threshold, and suggested verification action for expected peaks. Operators can adjust thresholds and review the audit trail.
- **Replay** follows the AADL campaign from bank declaration and operator approval through forecast revision, the Day −1 alert, and the Event Day forecast-versus-actual comparison.
- **Ask AI** drafts events and explains forecasts using data the signed-in account can access. Users review and submit drafts, and operators make approval decisions.

## How it works

![Hybrid forecasting pipeline, from synthetic transaction history and event governance to forecasts and alerts](./docs/figures/hybrid-forecasting.png)

The Next.js interface connects to a NestJS API backed by PostgreSQL. A separate FastAPI service runs the LightGBM volume and peak models and the first-hour seasonal autoregressive model. The API estimates an event's effect by comparing forecasts with and without that event. Regional allocations are estimates, and technical load metrics are simulated.

### Held-out October 2026 results

The evaluation uses a chronological split and compares weighted absolute percentage error (WAPE) with a same-hour-last-week baseline.

| Lead | Volume model WAPE | Baseline WAPE | Peak F1 |
| --- | ---: | ---: | ---: |
| 1 hour | 8.83% | 16.6% | 0.963 |
| 24 hours | 9.16% | 16.6% | 0.962 |
| 7 days | 9.53% | 16.9% | 0.988 |

The first-hour model achieved 8.50% WAPE on the matched October backtest. The 80% interval covered approximately 80% of October observations. Unannounced spikes and events outside the range seen in training are harder to forecast.

## Development

```sh
npm run install:all
npm run typecheck
npm run build
python scripts/package-build.py
```

The packaging script builds from the checked-out application with Docker and writes the root-level ZIP. See the [project scope](./docs/PROJECT.md), [API contract](./docs/API_CONTRACT.md), and [model service](./services/ml/README.md).

## Team and AI disclosure

Azzouz Abdellah Aimene · Maache Nourelhak · Maraf Mohamed Islam · Arbi Mohamed Diaaeddine

Development was AI-assisted with Claude Code and OpenAI Codex. The optional assistant uses Qwen on AI Grid and Whisper Large v3 Turbo on Groq. The team trained the forecasting models on the synthetic challenge pack.
