"""HTTP routes for the technical load layer (tech_sim.py). Read-only: nothing is stored.

POST /tech/outlook  forecast points -> load vs real capacity, P(load > 85 %), risk level and
                    SIMULATED latency / errors / CPU per bank-hour.
POST /tech/what-if  the same for one bank and window, before and after a lever
                    (scale-out, moved or added maintenance, traffic shift, deferred bill payments).

Every simulated value is flagged; load and P(load) come from the forecast and the real
banks.capacity_tx_per_hour. /predict and the frozen models are not involved.
"""
from __future__ import annotations

import math
from functools import lru_cache
from typing import Any

import pandas as pd
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

import tech_sim
from inference import resolve_student_pack_dir

router = APIRouter(prefix="/tech", tags=["technical load (simulated)"])


@lru_cache(maxsize=1)
def _reference() -> tuple[dict[str, float], list[tech_sim.Window]]:
    pack = resolve_student_pack_dir()
    banks = pd.read_csv(pack / "banks.csv")
    required = {"bank_id", "capacity_tx_per_hour"}
    if missing := sorted(required - set(banks.columns)):
        raise ValueError(f"banks.csv is missing columns: {', '.join(missing)}")
    if banks["bank_id"].isna().any() or banks["bank_id"].astype(str).str.strip().eq("").any():
        raise ValueError("banks.csv contains an empty bank_id.")
    if banks["bank_id"].duplicated().any():
        raise ValueError("banks.csv contains duplicate bank_id values.")
    values = pd.to_numeric(banks["capacity_tx_per_hour"], errors="coerce")
    if values.isna().any() or any(not math.isfinite(float(value)) or value <= 0 for value in values):
        raise ValueError("banks.csv contains a missing or nonpositive capacity_tx_per_hour.")
    capacity = dict(zip(banks["bank_id"].astype(str), values.astype(float)))
    return capacity, tech_sim.load_windows(pack)


def _reference_or_503() -> tuple[dict[str, float], list[tech_sim.Window]]:
    try:
        return _reference()
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise HTTPException(status_code=503, detail=f"ML reference data unavailable: {exc}") from exc


class PointInput(BaseModel):
    bank_id: str = Field(..., examples=["BNK_01"])
    hour: str = Field(..., examples=["2026-11-20T09:00:00.000Z"])
    channel: str = Field(..., examples=["GAB"])
    forecast: float = Field(..., ge=0)
    lower: float = Field(..., ge=0)
    upper: float = Field(..., ge=0)
    peak_score: float | None = None


class MaintenanceInput(BaseModel):
    start: str
    end: str


class OutlookRequest(BaseModel):
    points: list[PointInput] = Field(..., min_length=1, max_length=50_000)
    issued_at: str
    capacity_multiplier: float = Field(default=1.0, gt=0, le=5)
    planned_maintenance: list[MaintenanceInput] = Field(default_factory=list)
    planned_maintenance_bank_id: str | None = None
    seed: int = 7


class WhatIfRequest(BaseModel):
    points: list[PointInput] = Field(..., min_length=1, max_length=50_000)
    bank_id: str
    start: str
    end: str
    capacity_multiplier: float = Field(default=1.0, gt=0, le=5)
    move_maintenance_from: str | None = None
    move_maintenance_to: str | None = None
    add_maintenance: MaintenanceInput | None = None
    traffic_shift_pct: float = Field(default=0.0, ge=0, le=100)
    defer_pct: float = Field(default=0.0, ge=0, le=100)
    seed: int = 7


def _frame(points: list[PointInput]) -> pd.DataFrame:
    frame = pd.DataFrame([p.model_dump() for p in points])
    frame["hour"] = pd.to_datetime(frame["hour"], utc=True)
    unknown = set(frame["channel"]) - set(tech_sim.CHANNELS)
    if unknown:
        raise HTTPException(status_code=400, detail=f"Unknown channels: {sorted(unknown)}")
    return frame


@router.post("/outlook")
def outlook(req: OutlookRequest) -> dict[str, Any]:
    capacity, windows = _reference_or_503()
    frame = _frame(req.points)
    missing = set(frame["bank_id"]) - set(capacity)
    if missing:
        raise HTTPException(status_code=400, detail=f"Unknown banks: {sorted(missing)}")
    extra = [tech_sim.Window(req.planned_maintenance_bank_id, pd.Timestamp(m.start).tz_convert(tech_sim.TIME_ZONE),
                             pd.Timestamp(m.end).tz_convert(tech_sim.TIME_ZONE), "maintenance", "planned")
             for m in req.planned_maintenance]
    return tech_sim.outlook_payload(frame, capacity, [*windows, *extra], pd.Timestamp(req.issued_at),
                                    req.capacity_multiplier, req.seed)


@router.post("/what-if")
def what_if(req: WhatIfRequest) -> dict[str, Any]:
    capacity, windows = _reference_or_503()
    if req.bank_id not in capacity:
        raise HTTPException(status_code=400, detail="Unknown bank.")
    move = None
    if req.move_maintenance_from and req.move_maintenance_to:
        move = (pd.Timestamp(req.move_maintenance_from), pd.Timestamp(req.move_maintenance_to))
    add = (pd.Timestamp(req.add_maintenance.start), pd.Timestamp(req.add_maintenance.end)) if req.add_maintenance else None
    try:
        return tech_sim.what_if(
            _frame(req.points), capacity, windows, req.bank_id, pd.Timestamp(req.start), pd.Timestamp(req.end),
            capacity_multiplier=req.capacity_multiplier, move_maintenance=move, add_maintenance=add,
            traffic_shift_pct=req.traffic_shift_pct, defer_pct=req.defer_pct, seed=req.seed,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
