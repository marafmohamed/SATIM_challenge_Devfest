"""Starter FastAPI stub for the Transaction Forecast ML service.

Matches Section 6 of api_contract.md so apps/api can integrate against
either a local instance or a remote AI Grid deployment via ML_SERVICE_URL.
All data produced here is strictly synthetic and aggregated.
"""

from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import FastAPI
from pydantic import BaseModel, Field

app = FastAPI(
    title="Transaction Forecast ML Service",
    version="0.1.0",
    description="Starter stub for synthetic payment volume forecasting.",
)

Horizon = Literal["1h", "24h", "7d"]
Channel = Literal["all", "internet", "atm", "pos", "mobile", "cards"]


class EventInput(BaseModel):
    id: Optional[str] = None
    title: str
    category: str = "general"
    startAt: str
    endAt: str
    channels: list[str] = Field(default_factory=list)
    expectedImpact: Literal["low", "medium", "high"] = "medium"
    confidence: Literal["confirmed", "estimated", "proposed"] = "estimated"
    visibility: Literal["global", "org_private"] = "global"
    status: str = "approved"
    bankId: Optional[str] = None


class PredictRequest(BaseModel):
    horizon: Horizon = "24h"
    bankId: Optional[str] = None
    channel: Channel = "all"
    events: list[EventInput] = Field(default_factory=list)


class ForecastPoint(BaseModel):
    timestamp: str
    actual: Optional[int] = None
    forecast: int
    lowerBound: int
    upperBound: int
    isPeak: bool


class ForecastSummary(BaseModel):
    totalForecast: int
    deltaPct: float
    peakTimestamp: str
    peakVolume: int


class PredictResponse(BaseModel):
    horizon: Horizon
    series: list[ForecastPoint]
    summary: ForecastSummary
    note: str = "Stub estimate with synthetic uncertainty bounds."


class MetricsResponse(BaseModel):
    modelName: str
    baselineName: str
    mape: float
    baselineMape: float
    peakDetectionRate: float
    falseAlarmRate: float
    lastEvaluatedAt: str


@app.get("/health")
def health() -> dict[str, str]:
    return {
        "status": "ok",
        "service": "ml-stub",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.post("/predict", response_model=PredictResponse)
def predict(payload: PredictRequest) -> PredictResponse:
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    steps = 12 if payload.horizon == "1h" else (24 if payload.horizon == "24h" else 7)
    delta = (
        timedelta(minutes=5)
        if payload.horizon == "1h"
        else (timedelta(hours=1) if payload.horizon == "24h" else timedelta(days=1))
    )

    bank_scale = 0.35 if payload.bankId else 1.0
    event_boost = 1.0 + min(0.4, 0.15 * len(payload.events))
    base_volume = int(120_000 * bank_scale)
    peak_threshold = int(base_volume * 1.45)

    series: list[ForecastPoint] = []
    peak_volume = 0
    peak_timestamp = now.isoformat()
    total_forecast = 0

    for idx in range(steps):
        ts = now + delta * idx
        wave = 1.0 + (0.35 if idx in (steps // 2, steps // 2 + 1) else 0.08 * (idx % 3))
        forecast = int(base_volume * wave * event_boost)
        margin = int(forecast * 0.12)
        is_peak = forecast >= peak_threshold
        actual = int(forecast * 0.97) if idx < max(1, steps // 3) else None

        if forecast > peak_volume:
            peak_volume = forecast
            peak_timestamp = ts.isoformat()

        total_forecast += forecast
        series.append(
            ForecastPoint(
                timestamp=ts.isoformat(),
                actual=actual,
                forecast=forecast,
                lowerBound=max(0, forecast - margin),
                upperBound=forecast + margin,
                isPeak=is_peak,
            )
        )

    delta_pct = round((event_boost - 1.0) * 100.0, 1)

    return PredictResponse(
        horizon=payload.horizon,
        series=series,
        summary=ForecastSummary(
            totalForecast=total_forecast,
            deltaPct=delta_pct,
            peakTimestamp=peak_timestamp,
            peakVolume=peak_volume,
        ),
    )


@app.get("/metrics", response_model=MetricsResponse)
def metrics() -> MetricsResponse:
    return MetricsResponse(
        modelName="Event-Aware Gradient Boosting (Stub)",
        baselineName="Seasonal Naive 7d",
        mape=6.4,
        baselineMape=14.8,
        peakDetectionRate=0.89,
        falseAlarmRate=0.07,
        lastEvaluatedAt=datetime.now(timezone.utc).isoformat(),
    )
