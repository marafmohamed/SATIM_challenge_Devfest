"""FastAPI inference service for SATIM Transaction Forecast (nounou-jury-v2 + Mohamed lead-1 hybrid)."""

from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from inference import BASE_MODEL_VERSION, NounouModelEngine

_engine: NounouModelEngine | None = None
_load_error: str | None = None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global _engine, _load_error
    try:
        _engine = NounouModelEngine()
        _load_error = None
        print(
            f"[ml] Loaded {_engine.active_model_version} from {_engine.data_dir} "
            f"in {_engine.load_seconds}s "
            f"(hybrid_lead1={_engine.hybrid_lead1_status}, "
            f"history through {_engine.last_observed_hour.isoformat()})",
            flush=True,
        )
    except Exception as exc:  # pragma: no cover - surfaced via /health
        _engine = None
        _load_error = str(exc)
        print(f"[ml] Failed to initialize {BASE_MODEL_VERSION}: {exc}", flush=True)
    yield


app = FastAPI(
    title="SATIM Forecast ML Service",
    version="0.3.0",
    lifespan=lifespan,
)

# Technical load layer (simulated metrics on top of the forecast; /predict is unchanged).
from tech_routes import router as tech_router  # noqa: E402

app.include_router(tech_router)


class EligibleEventInput(BaseModel):
    id: str = ""
    version: int = 1
    title: str | None = None
    source: str = "declared"
    type: str = "other"
    confidence: str | None = None
    start: str
    end: str
    channels: list[str] = Field(default_factory=list)
    scope: str = "national"
    bank_id: str | None = None
    impact: int = 2
    status: str = "approved"
    eligible_at: str | None = None


class PredictRequest(BaseModel):
    bank_id: str = Field(..., examples=["BNK_01"])
    channel: str = Field(..., examples=["ECOMMERCE"])
    issued_at: str = Field(..., examples=["2026-10-31T23:00:00.000Z"])
    forecast_start: str = Field(..., examples=["2026-10-31T23:00:00.000Z"])
    horizon_hours: int = Field(default=168, ge=1, le=336)
    eligible_events: list[EligibleEventInput] = Field(default_factory=list)


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok" if _engine is not None else "degraded",
        "service": "ml-satim-forecast",
        "modelVersion": _engine.active_model_version if _engine else BASE_MODEL_VERSION,
        "models": _engine.model_versions_metadata() if _engine else None,
        "hybridLead1Enabled": _engine.hybrid_lead1_enabled if _engine else False,
        "hybridLead1Status": _engine.hybrid_lead1_status if _engine else "not_loaded",
        "goldenVerification": _engine.golden_report if _engine else None,
        "modelLoaded": _engine is not None,
        "loadSeconds": _engine.load_seconds if _engine else None,
        "lastObservedHour": _engine.last_observed_hour.isoformat() if _engine else None,
        "error": _load_error,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.post("/predict")
def predict(req: PredictRequest) -> dict[str, Any]:
    if _engine is None:
        raise HTTPException(
            status_code=503,
            detail=f"ML engine not initialized: {_load_error or 'unknown error'}",
        )
    try:
        return _engine.predict(
            bank_id=req.bank_id,
            channel=req.channel,
            issued_at=req.issued_at,
            forecast_start=req.forecast_start,
            horizon_hours=req.horizon_hours,
            eligible_events=[ev.model_dump() for ev in req.eligible_events],
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Inference failed: {exc}") from exc


@app.get("/metrics")
def metrics() -> dict[str, Any]:
    """Held-out October 2026 evaluation metrics for both Nounou and Mohamed lead-1 models."""
    cal_val = (
        _engine.mohamed_lead1.calibration_80["october_holdout_validation"]
        if _engine and _engine.mohamed_lead1
        else None
    )
    return {
        "modelVersion": _engine.active_model_version if _engine else BASE_MODEL_VERSION,
        "models": _engine.model_versions_metadata() if _engine else None,
        "evaluationMonth": "2026-10",
        "lead1HybridBacktest": {
            "modelVersion": "satim-2026-11-01-v1-rebuilt",
            "sourceCommit": "a826943",
            "metricLabel": "Matched October WAPE (backtest)",
            "matchedOctoberWape": 0.0850,
            "note": "8.50% is matched October WAPE on the holdout backtest, not a live deployed hybrid score.",
            "interval80HoldoutCoverage": cal_val["selected_coverage"] if cal_val else 0.8027,
            "intervalLevel": 0.8,
        },
        "nounouBase": {
            "modelVersion": BASE_MODEL_VERSION,
            "sourceTag": "nounou-jury-v2",
            "sourceCommit": "c437924",
            "volume": {
                "wape": {"1h": 0.0883, "24h": 0.0916, "168h": 0.0953},
                "baselineWape": {"1h": 0.1235, "24h": 0.1235, "168h": 0.1235},
                "interval80Coverage": {"1h": 0.778, "24h": 0.785, "168h": 0.789},
            },
            "peaks": {
                "threshold": 0.3,
                "f1": {"1h": 0.963, "24h": 0.962, "168h": 0.988},
                "precision": {"1h": 0.946, "24h": 0.942, "168h": 0.984},
                "recall": {"1h": 0.981, "24h": 0.983, "168h": 0.992},
            },
        },
    }
