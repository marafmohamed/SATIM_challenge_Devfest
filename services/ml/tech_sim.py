"""Technical load layer (`tech-sim-v1`): forecast volume -> load against real capacity ->
overload probability and SIMULATED technical metrics.

What is real, forecast and simulated (see 05_TECH_METRICS_GUIDE.md in the team handoff):
  * capacity_tx_per_hour (banks.csv) is real: "nominal indicative capacity of the authorisation
    front end, all channels combined";
  * load = volume / effective capacity: real in history, a forecast in the future;
  * P(load > theta) comes from the frozen model's 80 % range (a forecast, not simulated);
  * the technical error curve is FITTED on real declines (tools/fit_decline_curve.py);
  * latency, CPU, memory and in-flight requests are SIMULATED with the formulas below.

The pack has no technical metrics, and the data dictionary forbids claiming saturation: callers
must say "expected volume peak" and label every simulated number. Every function here is pure
and deterministic: noise comes from a hash of (seed, bank, hour, channel), never from global
random state, so the same input always gives the same output, and a what-if keeps the same
noise as its baseline.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, Mapping, Sequence

import numpy as np
import pandas as pd
from scipy.special import ndtr, ndtri

SIMULATOR_VERSION = "tech-sim-v1"
TIME_ZONE = "Africa/Algiers"
CHANNELS: tuple[str, ...] = ("GAB", "TPE", "ECOMMERCE", "MOBILE", "GUICHET")
HOUR = pd.Timedelta(hours=1)

Z80 = float(ndtri(0.9))  # 1.2816: an 80 % central interval spans +-1.2816 sigma
RISK_THETA = 0.85
P_HIGH = 0.30
P_MEDIUM = 0.10
PEAK_CUTOFF = 0.3

# Simulated latency: p95 at zero load per channel (ms), queueing factor, log-normal noise.
L0_MS: dict[str, float] = {"GAB": 180, "TPE": 150, "ECOMMERCE": 350, "MOBILE": 250, "GUICHET": 200}
QUEUE_K = 0.35
RHO_CAP = 0.98
LATENCY_NOISE_SIGMA = 0.08
P50_OVER_P95 = 0.45
ERROR_CAP = 0.6

AVAILABILITY_FACTOR = {"maintenance": 0.5, "incident": 0.4}

_CALIBRATION_FILE = Path(__file__).resolve().with_name("tech_sim_calibration.json")
_DEFAULT_CALIBRATION = {
    "error_curve": {"knee": 0.75, "slope": 0.208, "base_error": 0.002},
    "business_decline_by_channel": {"ECOMMERCE": 0.099, "MOBILE": 0.046, "GAB": 0.034, "TPE": 0.029, "GUICHET": 0.013},
    "bill_payment_share": {},
}


def load_calibration(path: Path | None = None) -> dict:
    """The data-fitted error curve and channel rates (tools/fit_decline_curve.py output).
    Falls back to the handoff's published values when the file is missing."""
    target = path or _CALIBRATION_FILE
    if target.exists():
        return json.loads(target.read_text(encoding="utf-8"))
    return _DEFAULT_CALIBRATION


# --------------------------------------------------------------------------------------------
# Deterministic noise
# --------------------------------------------------------------------------------------------

def _splitmix64(x: np.ndarray) -> np.ndarray:
    x = x.astype(np.uint64)
    with np.errstate(over="ignore"):
        x = x + np.uint64(0x9E3779B97F4A7C15)
        x = (x ^ (x >> np.uint64(30))) * np.uint64(0xBF58476D1CE4E5B9)
        x = (x ^ (x >> np.uint64(27))) * np.uint64(0x94D049BB133111EB)
        return x ^ (x >> np.uint64(31))


def stable_normal(seed: int, *keys: np.ndarray | int) -> np.ndarray:
    """Standard normal draws that depend only on (seed, keys): no global RNG state."""
    arrays = [np.asarray(k, dtype=np.int64) for k in keys]
    shape = np.broadcast_shapes(*(a.shape for a in arrays)) if arrays else ()
    h = np.full(shape, np.uint64(seed & 0xFFFFFFFFFFFFFFFF), dtype=np.uint64)
    for a in arrays:
        with np.errstate(over="ignore"):
            h = _splitmix64(h ^ np.broadcast_to(a, shape).astype(np.uint64))
    u = ((h >> np.uint64(11)).astype(np.float64) + 0.5) / float(1 << 53)
    return ndtri(u)


def _bank_key(bank_ids: Iterable[str]) -> np.ndarray:
    return np.array([sum((i + 1) * ord(ch) for i, ch in enumerate(str(b))) for b in bank_ids], dtype=np.int64)


def _hour_key(hours: pd.Series | pd.DatetimeIndex) -> np.ndarray:
    return (pd.DatetimeIndex(hours).tz_convert("UTC").asi8 // 3_600_000_000_000).astype(np.int64)


# --------------------------------------------------------------------------------------------
# Formulas (all vectorised, all monotonic in load)
# --------------------------------------------------------------------------------------------

def latency_factor(load: np.ndarray | float) -> np.ndarray:
    """Queueing-style p95 multiplier: 1 + k*rho/(1-rho) with rho capped at 0.98, and an extra
    linear term past 100 % load (queues build beyond capacity)."""
    load = np.asarray(load, dtype=float)
    rho = np.clip(load, 0.0, RHO_CAP)
    factor = 1.0 + QUEUE_K * rho / (1.0 - rho)
    return factor * np.where(load > 1.0, 1.0 + 2.0 * (load - 1.0), 1.0)


def tech_error_rate(load: np.ndarray | float, calibration: Mapping | None = None) -> np.ndarray:
    """Technical error rate: base + data-fitted hinge above the knee, plus a steep term past
    100 % load, capped at 60 %."""
    curve = (calibration or load_calibration())["error_curve"]
    load = np.asarray(load, dtype=float)
    rate = curve["base_error"] + curve["slope"] * np.clip(load - curve["knee"], 0.0, None)
    rate = rate + np.where(load > 1.0, 0.5 * (load - 1.0), 0.0)
    return np.clip(rate, 0.0, ERROR_CAP)


def excess_decline(load: np.ndarray | float, calibration: Mapping | None = None) -> np.ndarray:
    """The part of real declines the fitted curve attributes to load (hinge only, no base)."""
    curve = (calibration or load_calibration())["error_curve"]
    return curve["slope"] * np.clip(np.asarray(load, dtype=float) - curve["knee"], 0.0, None)


def cpu_pct(load: np.ndarray | float, noise: np.ndarray | float = 0.0) -> np.ndarray:
    return np.clip(8.0 + 85.0 * np.asarray(load, dtype=float) + 3.0 * np.asarray(noise), 0.0, 100.0)


def memory_pct(load: np.ndarray | float, noise: np.ndarray | float = 0.0) -> np.ndarray:
    return np.clip(40.0 + 25.0 * np.minimum(np.asarray(load, dtype=float), 1.2) + 2.0 * np.asarray(noise), 0.0, 100.0)


def p_over(forecast: np.ndarray | float, lower: np.ndarray | float, upper: np.ndarray | float,
           capacity: np.ndarray | float, theta: float = RISK_THETA) -> np.ndarray:
    """P(load > theta) with the forecast read as log-normal: median F, and the 80 % range [L, U]
    spanning +-1.2816 sigma on the log scale."""
    f = np.clip(np.asarray(forecast, dtype=float), 1e-9, None)
    lo = np.clip(np.asarray(lower, dtype=float), 1e-9, None)
    hi = np.clip(np.asarray(upper, dtype=float), 1e-9, None)
    cap = np.asarray(capacity, dtype=float)
    sigma = np.clip((np.log(hi) - np.log(lo)) / (2.0 * Z80), 1e-3, None)
    with np.errstate(divide="ignore"):
        z = (np.log(np.clip(theta * cap, 1e-9, None)) - np.log(f)) / sigma
    return np.clip(1.0 - ndtr(z), 0.0, 1.0)


def risk_level(p: np.ndarray | float, peak_active: np.ndarray | bool = False) -> np.ndarray:
    """high: P >= 0.30, or P >= 0.10 with an active peak alert on the bank's main channel;
    medium: P >= 0.10; low otherwise."""
    p = np.asarray(p, dtype=float)
    peak = np.asarray(peak_active, dtype=bool)
    return np.where((p >= P_HIGH) | ((p >= P_MEDIUM) & peak), "high", np.where(p >= P_MEDIUM, "medium", "low"))


# --------------------------------------------------------------------------------------------
# Maintenance and incident windows (real labels and declared events)
# --------------------------------------------------------------------------------------------

@dataclass(frozen=True)
class Window:
    bank_id: str | None  # None = every bank
    start: pd.Timestamp
    end: pd.Timestamp
    kind: str  # "maintenance" | "incident"
    source: str

    @property
    def factor(self) -> float:
        return AVAILABILITY_FACTOR[self.kind]

    def to_dict(self) -> dict:
        return {"bankId": self.bank_id, "start": self.start.isoformat(), "end": self.end.isoformat(),
                "kind": self.kind, "availability": self.factor, "source": self.source}


def load_windows(pack_dir: Path) -> list[Window]:
    """Maintenance and incident windows from the pack: `maintenance` and `incident_baisse`
    labels, plus approved declared "maintenance ou incident planifié" events. Labels are one row
    per channel, so windows are de-duplicated per (bank, start, end, kind)."""
    windows: dict[tuple, Window] = {}
    labels = pd.read_csv(pack_dir / "peak_labels_train.csv")
    for row in labels.itertuples():
        kind = {"maintenance": "maintenance", "incident_baisse": "incident"}.get(row.label_type)
        if kind is None:
            continue
        bank = row.bank_id if isinstance(row.bank_id, str) and row.bank_id else None
        start = pd.Timestamp(row.start_datetime).tz_convert(TIME_ZONE)
        end = pd.Timestamp(row.end_datetime).tz_convert(TIME_ZONE)
        windows.setdefault((bank, start, end, kind), Window(bank, start, end, kind, f"label:{row.label_id}"))
    declared = pd.read_csv(pack_dir / "declared_events.csv", encoding="utf-8", encoding_errors="replace")
    for row in declared.itertuples():
        if "maintenance" not in str(row.event_type) or not str(row.validation_status).startswith("approuv"):
            continue
        start = pd.Timestamp(row.start_datetime).tz_convert(TIME_ZONE)
        end = pd.Timestamp(row.end_datetime).tz_convert(TIME_ZONE)
        windows.setdefault((row.bank_id, start, end, "maintenance"),
                           Window(row.bank_id, start, end, "maintenance", f"declared:{row.declared_event_id}"))
    return sorted(windows.values(), key=lambda w: (w.start, w.bank_id or ""))


def availability(bank_ids: Sequence[str], hours: Sequence[pd.Timestamp] | pd.Series,
                 windows: Sequence[Window]) -> np.ndarray:
    """Availability per (bank, hour): 1.0, x0.5 in a maintenance window, x0.4 in an incident
    window (the lowest factor wins when windows overlap). An hour counts when it overlaps."""
    banks = np.asarray(bank_ids, dtype=object)
    starts = pd.DatetimeIndex(hours).tz_convert("UTC").asi8
    out = np.ones(len(banks), dtype=float)
    for w in windows:
        ws, we = w.start.tz_convert("UTC").value, w.end.tz_convert("UTC").value
        hit = (starts < we) & (starts + HOUR.value > ws)
        if w.bank_id is not None:
            hit &= banks == w.bank_id
        out = np.where(hit, np.minimum(out, w.factor), out)
    return out


# --------------------------------------------------------------------------------------------
# Outlook from forecast points
# --------------------------------------------------------------------------------------------

def _wide(points: pd.DataFrame, column: str) -> pd.DataFrame:
    wide = points.pivot_table(index=["bank_id", "hour"], columns="channel", values=column, aggfunc="sum", fill_value=0.0)
    return wide.reindex(columns=list(CHANNELS), fill_value=0.0)


def load_outlook(points: pd.DataFrame, capacity: Mapping[str, float], windows: Sequence[Window] = (),
                 capacity_multiplier: float = 1.0, theta: float = RISK_THETA) -> pd.DataFrame:
    """Per bank x hour: forecast F and 80 % range summed over channels (summing bounds is
    conservative: it assumes channels move together), effective capacity, load, P(load > theta)
    and risk level.

    `points` columns: bank_id, hour (tz-aware), channel, forecast, lower, upper, and optionally
    peak_score (the frozen peak model's score for that series and hour)."""
    pts = points.copy()
    pts["hour"] = pd.DatetimeIndex(pts["hour"]).tz_convert(TIME_ZONE)
    if "peak_score" not in pts:
        pts["peak_score"] = np.nan
    grouped = pts.groupby(["bank_id", "hour"])
    out = grouped[["forecast", "lower", "upper"]].sum().reset_index()
    # Peak alert on the bank's main channel (largest forecast that hour).
    main = pts.loc[grouped["forecast"].idxmax(), ["bank_id", "hour", "channel", "peak_score"]]
    out = out.merge(main.rename(columns={"channel": "main_channel"}), on=["bank_id", "hour"], how="left")
    volumes = _wide(pts, "forecast")
    out = out.merge(volumes.add_prefix("vol_").reset_index(), on=["bank_id", "hour"], how="left")

    out["capacity"] = out["bank_id"].map(capacity).astype(float)
    out["availability"] = availability(out["bank_id"], out["hour"], windows)
    out["capacity_multiplier"] = float(capacity_multiplier)
    out["effective_capacity"] = out["capacity"] * out["availability"] * capacity_multiplier
    out["load"] = out["forecast"] / out["effective_capacity"]
    out["load_lower"] = out["lower"] / out["effective_capacity"]
    out["load_upper"] = out["upper"] / out["effective_capacity"]
    out["p_over"] = p_over(out["forecast"], out["lower"], out["upper"], out["effective_capacity"], theta)
    out["peak_active"] = pd.to_numeric(out["peak_score"], errors="coerce").fillna(0.0).to_numpy() >= PEAK_CUTOFF
    out["risk_level"] = risk_level(out["p_over"], out["peak_active"])
    return out.sort_values(["bank_id", "hour"]).reset_index(drop=True)


def time_to_act(outlook: pd.DataFrame, issued_at: pd.Timestamp) -> dict[str, dict]:
    """Per bank: the first medium or high hour and how many hours remain until it."""
    result: dict[str, dict] = {}
    for bank, rows in outlook.groupby("bank_id"):
        risky = rows[rows["risk_level"] != "low"]
        if risky.empty:
            result[bank] = {"firstRiskyHour": None, "timeToActHours": None, "maxLoad": round(float(rows["load"].max()), 3)}
            continue
        first = risky["hour"].iloc[0]
        result[bank] = {
            "firstRiskyHour": first.isoformat(),
            "timeToActHours": max(0.0, round((first - issued_at).total_seconds() / 3600, 1)),
            "maxLoad": round(float(rows["load"].max()), 3),
        }
    return result


# --------------------------------------------------------------------------------------------
# Simulated metrics
# --------------------------------------------------------------------------------------------

def simulate_metrics(frame: pd.DataFrame, seed: int = 7, calibration: Mapping | None = None,
                     business_decline: np.ndarray | None = None) -> pd.DataFrame:
    """Simulated technical metrics per bank x hour.

    `frame` needs bank_id, hour, load and vol_<CHANNEL> columns (as returned by load_outlook or
    generate_history). `business_decline` overrides the channel-mean business decline rate (the
    history uses the real rate minus the fitted load excess)."""
    cal = calibration or load_calibration()
    n = len(frame)
    load = frame["load"].to_numpy(dtype=float)
    bank_k = _bank_key(frame["bank_id"])
    hour_k = _hour_key(frame["hour"])
    factor = latency_factor(load)
    out = pd.DataFrame({"bank_id": frame["bank_id"].to_numpy(), "hour": frame["hour"].to_numpy(), "load": load})

    volumes = np.column_stack([frame.get(f"vol_{c}", pd.Series(0.0, index=frame.index)).to_numpy(dtype=float)
                               for c in CHANNELS])
    total = volumes.sum(axis=1)
    p95 = np.zeros((n, len(CHANNELS)))
    for i, channel in enumerate(CHANNELS):
        noise = np.exp(LATENCY_NOISE_SIGMA * stable_normal(seed, bank_k, hour_k, i + 1))
        p95[:, i] = L0_MS[channel] * factor * noise
        out[f"p95_ms_{channel}"] = np.round(p95[:, i], 1)
    weights = np.where(total[:, None] > 0, volumes / np.where(total[:, None] > 0, total[:, None], 1.0), 1.0 / len(CHANNELS))
    out["p95_ms"] = np.round((p95 * weights).sum(axis=1), 1)
    out["p50_ms"] = np.round(P50_OVER_P95 * out["p95_ms"], 1)

    out["tech_error_rate"] = np.round(tech_error_rate(load, cal), 5)
    if business_decline is None:
        rates = np.array([cal["business_decline_by_channel"].get(c, 0.0) for c in CHANNELS])
        business_decline = np.where(total > 0, (volumes * rates).sum(axis=1) / np.where(total > 0, total, 1.0), 0.0)
    out["business_decline_rate"] = np.round(np.clip(business_decline, 0.0, 1.0), 5)
    out["total_decline_rate"] = np.round(np.clip(out["business_decline_rate"] + out["tech_error_rate"], 0.0, 1.0), 5)

    out["cpu_pct"] = np.round(cpu_pct(load, stable_normal(seed, bank_k, hour_k, 101)), 1)
    out["memory_pct"] = np.round(memory_pct(load, stable_normal(seed, bank_k, hour_k, 102)), 1)
    # Little's law: requests in flight = arrival rate (per second) x time in system (p50).
    out["in_flight"] = np.round((volumes / 3600.0 * (P50_OVER_P95 * p95 / 1000.0)).sum(axis=1), 2)
    out["is_simulated"] = True
    out["simulator_version"] = SIMULATOR_VERSION
    out["seed"] = seed
    return out


# --------------------------------------------------------------------------------------------
# Simulated history from REAL volumes
# --------------------------------------------------------------------------------------------

def generate_history(pack_dir: Path, seed: int = 7, calibration: Mapping | None = None) -> pd.DataFrame:
    """Simulated technical history for every real bank-hour (Jan 2025 - Oct 2026): real volumes,
    real capacity, real maintenance/incident windows, simulated latency/CPU/memory.

    Business declines = real decline rate minus the part the fitted curve attributes to load, so
    total declines stay close to the real ones (the real busiest hours already contain the excess)."""
    cal = calibration or load_calibration()
    capacity = pd.read_csv(pack_dir / "banks.csv").set_index("bank_id")["capacity_tx_per_hour"]
    tx = pd.read_csv(pack_dir / "transactions_hourly_train.csv",
                     usecols=["timestamp_hour", "bank_id", "channel", "tx_count", "declined_count"])
    hourly = tx.groupby(["timestamp_hour", "bank_id", "channel"], as_index=False)[["tx_count", "declined_count"]].sum()
    hourly["hour"] = pd.to_datetime(hourly["timestamp_hour"], utc=True).dt.tz_convert(TIME_ZONE)
    wide = hourly.pivot_table(index=["bank_id", "hour"], columns="channel", values="tx_count", aggfunc="sum", fill_value=0)
    wide = wide.reindex(columns=list(CHANNELS), fill_value=0)
    frame = wide.add_prefix("vol_").reset_index()
    declined = hourly.groupby(["bank_id", "hour"])["declined_count"].sum()
    frame["tx_count"] = wide.sum(axis=1).to_numpy()
    frame["declined_count"] = declined.reindex(pd.MultiIndex.from_frame(frame[["bank_id", "hour"]])).to_numpy()
    frame = frame[frame["tx_count"] > 0].reset_index(drop=True)

    windows = load_windows(pack_dir)
    frame["capacity"] = frame["bank_id"].map(capacity).astype(float)
    frame["availability"] = availability(frame["bank_id"], frame["hour"], windows)
    frame["effective_capacity"] = frame["capacity"] * frame["availability"]
    frame["load_nominal"] = frame["tx_count"] / frame["capacity"]
    frame["load"] = frame["tx_count"] / frame["effective_capacity"]
    real_decline = frame["declined_count"] / frame["tx_count"]
    business = np.clip(real_decline - excess_decline(frame["load_nominal"], cal), 0.0, 1.0)

    metrics = simulate_metrics(frame, seed=seed, calibration=cal, business_decline=business.to_numpy())
    metrics.insert(2, "tx_count", frame["tx_count"].to_numpy())
    metrics.insert(3, "real_decline_rate", np.round(real_decline.to_numpy(), 5))
    metrics.insert(4, "availability", frame["availability"].to_numpy())
    metrics.insert(5, "load_nominal", np.round(frame["load_nominal"].to_numpy(), 4))
    metrics["load"] = np.round(metrics["load"], 4)
    return metrics


# --------------------------------------------------------------------------------------------
# What-if
# --------------------------------------------------------------------------------------------

def what_if(points: pd.DataFrame, capacity: Mapping[str, float], windows: Sequence[Window], bank_id: str,
            start: pd.Timestamp, end: pd.Timestamp, *, capacity_multiplier: float = 1.0,
            move_maintenance: tuple[pd.Timestamp, pd.Timestamp] | None = None,
            add_maintenance: tuple[pd.Timestamp, pd.Timestamp] | None = None,
            traffic_shift_pct: float = 0.0, defer_pct: float = 0.0, seed: int = 7,
            calibration: Mapping | None = None, theta: float = RISK_THETA) -> dict:
    """Before/after for one bank over [start, end): load, P(load > theta), risk level and the
    simulated p95 and technical error rate. Every effect is SIMULATED.

    - capacity_multiplier: scale out (1.25 = +25 % capacity);
    - move_maintenance: (old_start, new_start) moves that bank's window, keeping its length;
    - add_maintenance: (start, end) adds a planned maintenance window (50 % availability);
    - traffic_shift_pct: share of ECOMMERCE + MOBILE moved to a secondary node with spare capacity;
    - defer_pct: share of the deferrable bill payments (PAIEMENT_FACTURE share per channel,
      measured on the pack) moved to off-peak hours."""
    cal = calibration or load_calibration()
    start = pd.Timestamp(start).tz_convert(TIME_ZONE)
    end = pd.Timestamp(end).tz_convert(TIME_ZONE)
    pts = points[points["bank_id"] == bank_id].copy()
    pts["hour"] = pd.DatetimeIndex(pts["hour"]).tz_convert(TIME_ZONE)
    pts = pts[(pts["hour"] >= start) & (pts["hour"] < end)]
    if pts.empty:
        raise ValueError("No forecast points for that bank and window.")

    before_windows = list(windows)
    after_windows = list(windows)
    if add_maintenance is not None:
        add = Window(bank_id, pd.Timestamp(add_maintenance[0]).tz_convert(TIME_ZONE),
                     pd.Timestamp(add_maintenance[1]).tz_convert(TIME_ZONE), "maintenance", "what-if:planned")
        before_windows.append(add)
        after_windows.append(add)
    moved = None
    if move_maintenance is not None:
        old_start = pd.Timestamp(move_maintenance[0]).tz_convert(TIME_ZONE)
        new_start = pd.Timestamp(move_maintenance[1]).tz_convert(TIME_ZONE)
        for i, w in enumerate(after_windows):
            if w.kind == "maintenance" and w.bank_id == bank_id and w.start == old_start:
                moved = Window(bank_id, new_start, new_start + (w.end - w.start), "maintenance", f"{w.source}+moved")
                after_windows[i] = moved
                break
        if moved is None:
            raise ValueError("No maintenance window for that bank starts at the given time.")

    shifted = pts.copy()
    scale = np.ones(len(shifted))
    if traffic_shift_pct:
        scale = np.where(shifted["channel"].isin(["ECOMMERCE", "MOBILE"]), scale * (1 - traffic_shift_pct / 100.0), scale)
    if defer_pct:
        shares = cal.get("bill_payment_share", {}).get(bank_id, {})
        bill = shifted["channel"].map(lambda c: shares.get(c, 0.0)).to_numpy(dtype=float)
        scale = scale * (1 - bill * defer_pct / 100.0)
    for col in ("forecast", "lower", "upper"):
        shifted[col] = shifted[col] * scale

    before = load_outlook(pts, capacity, before_windows, 1.0, theta)
    after = load_outlook(shifted, capacity, after_windows, capacity_multiplier, theta)
    before_m = simulate_metrics(before, seed, cal)
    after_m = simulate_metrics(after, seed, cal)

    def rows(outlook: pd.DataFrame, metrics: pd.DataFrame) -> list[dict]:
        return [
            {
                "hour": o.hour.isoformat(), "load": round(o.load, 3), "pOver": round(o.p_over, 3),
                "riskLevel": o.risk_level, "availability": o.availability,
                "p95Ms": float(m.p95_ms), "techErrorRate": float(m.tech_error_rate),
            }
            for o, m in zip(outlook.itertuples(), metrics.itertuples())
        ]

    changed = [h.isoformat() for h, a, b in zip(before["hour"], before["risk_level"], after["risk_level"]) if a != b]
    return {
        "bankId": bank_id,
        "window": {"start": start.isoformat(), "end": end.isoformat()},
        "levers": {"capacityMultiplier": capacity_multiplier, "trafficShiftPct": traffic_shift_pct, "deferPct": defer_pct,
                   "moveMaintenance": moved.to_dict() if moved else None,
                   "addMaintenance": add_maintenance and [pd.Timestamp(t).isoformat() for t in add_maintenance]},
        "before": rows(before, before_m),
        "after": rows(after, after_m),
        "summary": {
            "maxLoadBefore": round(float(before["load"].max()), 3), "maxLoadAfter": round(float(after["load"].max()), 3),
            "maxPOverBefore": round(float(before["p_over"].max()), 3), "maxPOverAfter": round(float(after["p_over"].max()), 3),
            "highHoursBefore": int((before["risk_level"] == "high").sum()), "highHoursAfter": int((after["risk_level"] == "high").sum()),
        },
        "changedHours": changed,
        "isSimulated": True,
        "simulatorVersion": SIMULATOR_VERSION,
        "seed": seed,
    }


def outlook_payload(points: pd.DataFrame, capacity: Mapping[str, float], windows: Sequence[Window],
                    issued_at: pd.Timestamp, capacity_multiplier: float = 1.0, seed: int = 7,
                    theta: float = RISK_THETA) -> dict:
    """JSON-ready outlook: per bank-hour load, P(load > theta), risk and simulated metrics."""
    outlook = load_outlook(points, capacity, windows, capacity_multiplier, theta)
    metrics = simulate_metrics(outlook, seed)
    hours = [
        {
            "bankId": o.bank_id, "hour": o.hour.isoformat(), "forecast": round(o.forecast), "lower": round(o.lower),
            "upper": round(o.upper), "capacity": round(o.effective_capacity), "availability": o.availability,
            "load": round(o.load, 3), "loadLower": round(o.load_lower, 3), "loadUpper": round(o.load_upper, 3),
            "pOver": round(o.p_over, 3), "riskLevel": o.risk_level, "mainChannel": o.main_channel,
            "peakScore": None if pd.isna(o.peak_score) else round(float(o.peak_score), 3),
            "simulated": {
                "p50Ms": float(m.p50_ms), "p95Ms": float(m.p95_ms), "techErrorRate": float(m.tech_error_rate),
                "businessDeclineRate": float(m.business_decline_rate), "cpuPct": float(m.cpu_pct),
                "memoryPct": float(m.memory_pct), "inFlight": float(m.in_flight),
            },
        }
        for o, m in zip(outlook.itertuples(), metrics.itertuples())
    ]
    return {
        "theta": theta,
        "hours": hours,
        "banks": time_to_act(outlook, pd.Timestamp(issued_at).tz_convert(TIME_ZONE)),
        "isSimulated": True,
        "simulatorVersion": SIMULATOR_VERSION,
        "seed": seed,
        "notes": "load and pOver come from the forecast and the real capacity; every 'simulated' value is simulated",
    }
