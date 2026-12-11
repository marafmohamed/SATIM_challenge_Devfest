"""Mohamed's plain seasonal log-AR + lead-1 event adjustment with calibrated 80% bounds.

Loads the versioned artifacts in ``services/ml/mohamed_model/`` rebuilt from
``origin/feat/hourly-model`` (commit ``a826943``, release ``satim-2026-11-01-v1-rebuilt``):
- ``forecast_models.json``: 25 bank/channel plain seasonal log-AR models
- ``event_effects.json``: lead-1 event effect lookup table (bank -> pooled -> none)
- ``calibration_80.json``: 80% first-hour uncertainty range calibrated on walk-forward
  out-of-sample lead-1 log errors (honest unseen October 2026 coverage: 80.27%)
- ``golden_cases.json``: worked reference cases verified at startup/tests
- ``MANIFEST.json``: SHA-256 integrity manifest
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

SERVICE_DIR = Path(__file__).resolve().parent
MOHAMED_DIR = SERVICE_DIR / "mohamed_model"
TIME_ZONE = "Africa/Algiers"
HOUR = pd.Timedelta(hours=1)
LEAD_IN = 6 * HOUR

# Mirror category normalization so English app aliases match French dataset keys
CALENDAR_TYPE_ALIASES: dict[str, str] = {
    "payday": "salaires/pensions/prestations",
    "salary": "salaires/pensions/prestations",
    "salaires": "salaires/pensions/prestations",
    "eid": "fête religieuse",
    "religious_holiday": "fête religieuse",
    "national_holiday": "jour férié national",
    "tourism": "activité touristique",
    "football_match": "sport",
    "sport": "sport",
    "deadline": "échéance administrative ou financière",
    "housing_deadline": "échéance administrative ou financière",
    "sales_campaign": "soldes et campagnes commerciales",
    "school_start": "rentrée scolaire",
    "ramadan": "Ramadan",
}

DECLARED_TYPE_ALIASES: dict[str, str] = {
    "merchant_promotion": "promotion commerçant",
    "subscription_campaign": "campagne de souscription",
    "bill_campaign": "campagne de factures",
    "aadl_installment": "tranche AADL",
    "housing_deadline": "tranche AADL",
    "aadl": "tranche AADL",
    "digital_service_launch": "mise en service d'un service numérique",
    "planned_maintenance": "maintenance ou incident planifié",
    "maintenance": "maintenance ou incident planifié",
    "ticket_drop": "billetterie en ligne",
    "online_ticketing": "billetterie en ligne",
    "football_match": "billetterie en ligne",
}


@dataclass(frozen=True)
class Lead1Prediction:
    baseline_tx_count: float
    forecast_tx_count: float
    lower_tx_count: float
    upper_tx_count: float
    interval_level: float
    log_effect: float
    effect_from: dict[str, Any] | None


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest().upper()


def _to_local_ts(value: str | pd.Timestamp) -> pd.Timestamp:
    ts = pd.Timestamp(value)
    if pd.isna(ts) or ts.tzinfo is None:
        raise ValueError(f"Expected timezone-aware timestamp, got {value!r}")
    return ts.tz_convert(TIME_ZONE)


def _weekly_slot(ts: pd.Timestamp) -> int:
    return int(ts.dayofweek * 24 + ts.hour)


def _event_phase(target: pd.Timestamp, start: pd.Timestamp, end: pd.Timestamp) -> str | None:
    if target < start - LEAD_IN or target >= end:
        return None
    if target < start:
        return "before"
    if target == start:
        return "onset"
    if target < start + LEAD_IN:
        return "first_six"
    return "later"


def _normalize_kind(source: str, raw_type: str | None) -> str:
    raw = (raw_type or "").strip()
    if source == "calendar":
        return CALENDAR_TYPE_ALIASES.get(raw.lower(), raw)
    return DECLARED_TYPE_ALIASES.get(raw.lower(), raw)


class MohamedLead1Predictor:
    """Plain seasonal log-AR + lead-1 event adjustment + calibrated 80% bounds."""

    def __init__(self, bundle_dir: Path | None = None) -> None:
        self.bundle_dir = Path(bundle_dir) if bundle_dir else MOHAMED_DIR
        manifest_path = self.bundle_dir / "MANIFEST.json"
        if not manifest_path.exists():
            raise FileNotFoundError(f"Missing Mohamed bundle manifest: {manifest_path}")

        self.manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        self.release_id: str = str(self.manifest["release_id"])
        self.source_commit: str = str(self.manifest["source_commit"])

        # Verify SHA-256 of every bundled file before loading
        for item in self.manifest["files"]:
            fp = self.bundle_dir / item["path"]
            if not fp.exists():
                raise FileNotFoundError(f"Missing Mohamed artifact: {fp}")
            actual = _sha256_file(fp)
            if actual != item["sha256"]:
                raise ValueError(
                    f"SHA-256 mismatch for {item['path']}: expected {item['sha256']}, got {actual}"
                )

        models_doc = json.loads((self.bundle_dir / "forecast_models.json").read_text(encoding="utf-8"))
        self.lags = tuple(int(x) for x in models_doc["lags"])
        self.series_models: dict[tuple[str, str], dict[str, np.ndarray]] = {}
        for row in models_doc["series"]:
            key = (str(row["bank_id"]), str(row["channel"]))
            plain = row["plain"]
            self.series_models[key] = {
                "profile": np.asarray(plain["profile"], dtype=np.float64),
                "coefficients": np.asarray(plain["coefficients"], dtype=np.float64),
            }

        # Index lead-1 event effects only (horizon_hours == 1)
        effects_doc = json.loads((self.bundle_dir / "event_effects.json").read_text(encoding="utf-8"))
        self.bank_effects: dict[tuple[str, str, str, str, str], dict[str, Any]] = {}
        self.pooled_effects: dict[tuple[str, str, str, str], dict[str, Any]] = {}
        for entry in effects_doc["effects"]:
            if int(entry["horizon_hours"]) != 1:
                continue
            if entry["scope"] == "bank":
                self.bank_effects[
                    (
                        str(entry["bank_id"]),
                        str(entry["source"]),
                        str(entry["kind"]),
                        str(entry["channel"]),
                        str(entry["phase"]),
                    )
                ] = entry
            elif entry["scope"] == "pooled":
                self.pooled_effects[
                    (
                        str(entry["source"]),
                        str(entry["kind"]),
                        str(entry["channel"]),
                        str(entry["phase"]),
                    )
                ] = entry

        # Load calibrated 80% range for lead-1 predictor
        self.calibration_80 = json.loads(
            (self.bundle_dir / "calibration_80.json").read_text(encoding="utf-8")
        )
        if abs(float(self.calibration_80.get("interval_level", 0.0)) - 0.8) > 1e-6:
            raise ValueError("Mohamed lead-1 calibration_80.json must have interval_level == 0.8")
        self.conformal_log_shift = float(self.calibration_80["conformal_log_shift"])
        self.range_80_by_series: dict[tuple[str, str], tuple[float, float]] = {}
        for row in self.calibration_80["series"].values():
            self.range_80_by_series[(str(row["bank_id"]), str(row["channel"]))] = (
                float(row["q10"]),
                float(row["q90"]),
            )

        self.golden_doc = json.loads((self.bundle_dir / "golden_cases.json").read_text(encoding="utf-8"))
        self.golden_verified = False

    def predict_lead1(
        self,
        *,
        bank_id: str,
        channel: str,
        target_ts: pd.Timestamp,
        issued_ts: pd.Timestamp,
        counts_matrix: np.ndarray,
        origin_hour: pd.Timestamp,
        series_idx: int,
        eligible_events: list[dict[str, Any]],
    ) -> Lead1Prediction:
        key = (bank_id, channel)
        if key not in self.series_models:
            raise ValueError(f"No Mohamed log-AR model for {bank_id}/{channel}")

        model = self.series_models[key]
        profile = model["profile"]
        coefs = model["coefficients"]

        target_local = _to_local_ts(target_ts).floor("h")
        issued_local = _to_local_ts(issued_ts).floor("h")
        target_pos = int((target_local - origin_hour) // HOUR)
        n_obs = counts_matrix.shape[0]

        # Plain seasonal log-AR for lead 1:
        # missing historical lag falls back to 0 residual (= seasonal profile level)
        lag_residuals = np.zeros(len(self.lags), dtype=np.float64)
        for i, lag in enumerate(self.lags):
            lag_pos = target_pos - lag
            if 0 <= lag_pos < n_obs:
                val = counts_matrix[lag_pos, series_idx]
                if np.isfinite(val):
                    lag_ts = origin_hour + lag_pos * HOUR
                    lag_residuals[i] = np.log1p(float(val)) - profile[_weekly_slot(lag_ts)]

        expected = profile[_weekly_slot(target_local)]
        deviation = float(coefs[0] + np.dot(lag_residuals, coefs[1:]))
        log_baseline = max(0.0, expected + deviation)
        baseline = float(np.expm1(log_baseline))

        # Lead-1 event effect lookup (bank -> pooled -> none; largest |log_effect| wins)
        best_effect = 0.0
        best_meta: dict[str, Any] | None = None

        for ev in eligible_events:
            source = str(ev.get("source") or "declared").strip().lower()
            confidence = str(ev.get("confidence") or "confirmed").strip().lower()
            status = str(ev.get("status") or "approved").strip().lower()

            if source == "calendar":
                if confidence == "proposed":
                    continue
                scope = str(ev.get("scope") or "national").strip().lower()
                if scope and scope != "national":
                    continue
            else:
                if status == "rejected":
                    continue
                ev_bank = ev.get("bank_id")
                if ev_bank and str(ev_bank) != bank_id:
                    continue

            raw_channels = {str(c).strip().upper() for c in (ev.get("channels") or [])}
            if channel not in raw_channels:
                continue

            eligible_at = ev.get("eligible_at")
            if eligible_at:
                known_from = _to_local_ts(eligible_at)
                if issued_local < known_from:
                    continue

            start_ts = _to_local_ts(ev["start"]).floor("h")
            end_ts = _to_local_ts(ev["end"]).ceil("h")
            if end_ts <= start_ts:
                continue

            phase = _event_phase(target_local, start_ts, end_ts)
            if phase is None:
                continue

            kind = _normalize_kind(source, ev.get("type"))
            entry = self.bank_effects.get((bank_id, source, kind, channel, phase))
            if entry is None:
                entry = self.pooled_effects.get((source, kind, channel, phase))
            if entry is None:
                continue

            eff = float(entry["log_effect"])
            if abs(eff) > abs(best_effect):
                best_effect = eff
                best_meta = {
                    "source": source,
                    "event_id": str(ev.get("id") or ""),
                    "kind": kind,
                    "phase": phase,
                    "entry_scope": str(entry["scope"]),
                    "effect_horizon": 1,
                    "log_effect": round(eff, 5),
                }

        adjusted = (
            float(max(0.0, np.expm1(np.log1p(baseline) + best_effect)))
            if best_meta is not None
            else baseline
        )

        # Calibrated 80% uncertainty range for lead 1 (matches Nounou's 0.8 interval_level)
        q10, q90 = self.range_80_by_series[key]
        log_adj = np.log1p(adjusted)
        lower = float(max(0.0, min(adjusted, np.expm1(log_adj + q10 - self.conformal_log_shift))))
        upper = float(max(adjusted, np.expm1(log_adj + q90 + self.conformal_log_shift)))

        return Lead1Prediction(
            baseline_tx_count=baseline,
            forecast_tx_count=adjusted,
            lower_tx_count=lower,
            upper_tx_count=upper,
            interval_level=0.8,
            log_effect=best_effect,
            effect_from=best_meta,
        )

    def verify_golden_cases(
        self,
        *,
        counts_matrix: np.ndarray,
        origin_hour: pd.Timestamp,
        series_index_map: dict[tuple[str, str], int],
    ) -> dict[str, Any]:
        """Verify lead-1 plain AR & event-adjusted count against Mohamed's golden_cases.json."""
        results = []
        max_rel_err = 0.0
        for case in self.golden_doc["cases"]:
            bank_id = case["bank_id"]
            channel = case["channel"]
            issued_ts = _to_local_ts(case["issued_at"])
            expected_lead1 = case["expected"][0]
            target_ts = _to_local_ts(expected_lead1["target_hour_start"])

            # Convert golden case's events into our API eligible_events shape
            api_events = []
            for ke in case.get("events", []):
                api_events.append(
                    {
                        "id": ke["event_id"],
                        "source": ke["source"],
                        "type": ke["kind"],
                        "confidence": "confirmed",
                        "status": "approved",
                        "scope": "national",
                        "bank_id": bank_id if ke["source"] == "declared" else None,
                        "channels": [channel],
                        "start": ke["start"],
                        "end": ke["end"],
                        "eligible_at": case["issued_at"],
                    }
                )

            pred = self.predict_lead1(
                bank_id=bank_id,
                channel=channel,
                target_ts=target_ts,
                issued_ts=issued_ts,
                counts_matrix=counts_matrix,
                origin_hour=origin_hour,
                series_idx=series_index_map[(bank_id, channel)],
                eligible_events=api_events,
            )
            exp_base = float(expected_lead1["baseline"])
            exp_adj = float(expected_lead1["adjusted"])
            base_err = abs(pred.baseline_tx_count - exp_base) / max(abs(exp_base), 1e-9)
            adj_err = abs(pred.forecast_tx_count - exp_adj) / max(abs(exp_adj), 1e-9)
            max_rel_err = max(max_rel_err, base_err, adj_err)
            if base_err > 1e-7 or adj_err > 1e-7:
                raise AssertionError(
                    f"Mohamed golden case mismatch for {bank_id}/{channel} lead 1: "
                    f"baseline {pred.baseline_tx_count} vs {exp_base}, "
                    f"adjusted {pred.forecast_tx_count} vs {exp_adj}"
                )
            results.append(
                {
                    "bank_id": bank_id,
                    "channel": channel,
                    "baseline": round(pred.baseline_tx_count, 6),
                    "adjusted": round(pred.forecast_tx_count, 6),
                    "expected_adjusted": round(exp_adj, 6),
                    "rel_err": adj_err,
                    "range_80": [round(pred.lower_tx_count, 2), round(pred.upper_tx_count, 2)],
                }
            )

        self.golden_verified = True
        return {
            "verified": True,
            "cases_checked": len(results),
            "max_rel_err": max_rel_err,
            "cases": results,
        }
