# Using the frozen forecast models through an API

Release **`satim-2026-11-01-v1`** is stored in the [frozen release directory](../output/hourly-model/frozen/satim-2026-11-01-v1/). Use the [release manifest](../output/hourly-model/frozen/satim-2026-11-01-v1/release-manifest.json) to verify the files and identify the exact version served with each prediction. This page specifies the NestJS API contract. Implement the route in the backend using the [forecast computation and event rules](app-forecast-integration.md).

The frozen directory and synthetic pack are local, gitignored assets. A teammate
can use a copy of the complete frozen directory from an authorized project
workspace, or [rebuild the app bundle](app-forecast-integration.md#the-bundle)
with their own copy of the pack. A rebuilt bundle is a separate build. Verify
against the original release manifest when byte-for-byte reuse is needed.

## Load the release

Point the backend at the versioned directory and verify every artifact against its recorded SHA-256 before accepting requests. Keep the bundle on the server. `forecast_models.json`, `event_effects.json`, and the fixtures contain data or model parameters scoped to individual banks. Responses include only forecasts and event explanations the requester is authorized to see.

```powershell
$env:FORECAST_RELEASE_DIR = (Resolve-Path -LiteralPath 'output/hourly-model/frozen/satim-2026-11-01-v1').Path
$releaseManifest = Get-Content -LiteralPath (Join-Path $env:FORECAST_RELEASE_DIR 'release-manifest.json') -Raw | ConvertFrom-Json
foreach ($artifact in $releaseManifest.files) {
    $artifactPath = Join-Path $env:FORECAST_RELEASE_DIR $artifact.path
    $actualHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $artifactPath -ErrorAction Stop).Hash
    if ($actualHash -ne $artifact.sha256) { throw "Checksum mismatch for $($artifact.path)" }
}
```

| File | API use |
|---|---|
| `forecast_models.json` | Plain log-volume AR for 25 bank/channel series, their launch dates, historical means, peak thresholds, and short-range error ranges. The holiday-filtered parameters are a candidate included for research. |
| `event_effects.json` | The 1,050 learned effect entries and their lookup rules. Use the lead-1 entry for the first bucket and lead-24 entries for buckets 2–24. |
| `weekly_curves.csv` | Precomputed 168-hour LightGBM curves for the demo issue `2026-11-01T00:00:00+01:00`. The API can serve these directly. |
| `selected-models/manifest.json` and five `*.weekly.lgb.txt` files | Saved boosters and their exact feature order for a future inference worker that receives fresh hourly history. Use `forecast_models.json` for short-range inference. |
| `golden_cases.json` | Four worked cases containing expected forecasts, event explanations, and alert flags for the backend acceptance tests. |

The short-range model and event table use history before **1 November 2026**. The saved weekly boosters were fitted before **1 October 2026**. Their demonstration curve uses observed inputs through **31 October**. The manifest records both cutoffs, software versions, Git revision, and source hashes. Keep this release directory pinned when comparing against future actuals. Publish changed weights, thresholds, or event tables under a new release ID.

## Forecast endpoint

`GET /api/v1/forecasts` returns one bank/channel forecast at a specific issue time. `issued_at` is the start of the first forecast hour. Use whole-hour timestamps in Africa/Algiers with offset `+01:00`.

| Query parameter | Values |
|---|---|
| `bank_id` | Requested bank ID, checked against the caller's authorized bank scope before fetching data. |
| `channel` | `GAB`, `MOBILE`, `ECOMMERCE`, `TPE`, or `GUICHET`. |
| `issued_at` | Issue timestamp, for example `2026-11-01T00:00:00+01:00`. |
| `horizon_hours` | `1`, `24`, or `168`. |

Example request after the route is implemented. URL encoding preserves the `+` in the time offset.

```powershell
curl.exe --get 'http://localhost:3000/api/v1/forecasts' `
  -H "Authorization: Bearer $token" `
  --data-urlencode 'bank_id=BNK_03' `
  --data-urlencode 'channel=MOBILE' `
  --data-urlencode 'issued_at=2026-11-01T00:00:00+01:00' `
  --data-urlencode 'horizon_hours=1'
```

Example response values from the frozen fixture:

```json
{
  "model_release": "satim-2026-11-01-v1",
  "bank_id": "BNK_03",
  "channel": "MOBILE",
  "issued_at": "2026-11-01T00:00:00+01:00",
  "horizon_hours": 1,
  "forecast_total_tx_count": 2544.088523933234,
  "peak_threshold_tx_per_hour": 4632.522872672747,
  "hours": [
    {
      "lead_hour": 1,
      "target_hour_start": "2026-11-01T00:00:00+01:00",
      "baseline_tx_count": 2544.088523933234,
      "forecast_tx_count": 2544.088523933234,
      "estimated_range_tx_count": {"low": 2118.3417954341526, "high": 3054.6117405723057},
      "expected_volume_peak": false,
      "event_effect": null
    }
  ]
}
```

**For 1 and 24 hours**, query a continuous grid of 168 preceding hourly buckets for the authorized series. Individual unknown counts stay `null`. Compute the recursive AR baseline, then apply eligible event adjustments to the appropriate predicted hours. Query the event version known at `issued_at` and enforce status, channel, and bank scope on the server. Recalculate for a new issue after an approval, edit, or rejection. Preserve previously issued forecasts with their model version and issue timestamp.

**For 168 hours**, serve all 168 values from the weekly LightGBM curve for the demonstration issue. The day and week views use separate curves and their first 24 hours can differ. For another issue time, a worker can load the frozen LightGBM booster, build features in `weekly_predictors` order from the latest 168 closed buckets, and forecast a new curve. The [feature guide](hourly-training.md#one-model-per-bank-for-leads-1-through-168) and [`build_lead_rows`](../scripts/compare_hourly_leads.py) define the inputs. Until that worker is available, return `422` with code `FORECAST_ISSUE_UNAVAILABLE` for other weekly issue times. Apply event adjustments to the short-range response.

Sum the returned hourly counts to compute `forecast_total_tx_count`. Check the channel launch date before issuing a forecast. Return the short-range residual-based range as an estimate. Weekly LightGBM needs dedicated uncertainty calibration, so the proposed weekly response may return a `null` range. Calculate `expected_volume_peak` using the unrounded hourly forecast and a **strict `>`** comparison with `peak_threshold_tx_per_hour`. This threshold is **1.30 times the mean of all observed historical hours for that bank and channel**. Use the label **expected volume peak**.

Use `401` when authentication fails, `403` when the bank falls outside the caller's scope, and `400` for invalid inputs. Use `422` for a valid request that lacks an eligible channel, a supported issue time, or the required history. An unavailable or invalid release should fail startup or return `503`.

## Acceptance checks

1. Reproduce all four `golden_cases.json` fixtures. Match the hourly count values to relative tolerance `1e-9` and match each alert flag exactly. A count exactly equal to the threshold has `expected_volume_peak: false`.
2. For the simulated November 1 issue, compare BNK_03 mobile with and without the approved declaration visible at issuance. At **12:00 UTC+01:00** the opening-hour forecast moves from **5,819.31 to 10,791.73**. Both values exceed **4,632.52**. The fixture checks the change in count and its explanation, with 14 peak hours in either case.
3. Verify that a pending or rejected declaration has no effect unless its pending visibility explicitly permits immediate publication. Check that an eligible private declaration can move only its own bank's affected channel. A request for another bank's data from a bank user must fail.
4. Verify the weekly route returns 168 rows for the demonstration issue, one row per hour. Verify that an unsupported issue time produces the documented response.

The local freeze verified the SHA-256 of every packaged artifact, reproduced all 4,200 weekly values from the saved boosters, and checked the 96 short-range forecast rows and flag pairs in the four fixtures.
