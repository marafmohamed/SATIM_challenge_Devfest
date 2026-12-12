"""Live inference engine wrapping the frozen nounou-jury-v2 model bundle.

Reuses the frozen feature builders and artifacts in ``services/ml/nounou_model``
(sourced from tag ``nounou-jury-v2``, commit ``c437924``) without modifying any
frozen file. Loads historical transactions, banks, events, peak labels, and
LightGBM models once at startup, then scores arbitrary future horizons using the
API's point-in-time ``eligible_events`` so with-event and without-event runs
reflect live governance changes accurately.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
from dataclasses import dataclass
from pathlib import Path
from time import perf_counter
from typing import Any

import joblib
import lightgbm as lgb
import numpy as np
import pandas as pd
from scipy.special import expit

SERVICE_DIR = Path(__file__).resolve().parent
NOUNOU_DIR = SERVICE_DIR / "nounou_model"
NOUNOU_CODE_DIR = NOUNOU_DIR / "code"
if str(NOUNOU_CODE_DIR) not in sys.path:
    sys.path.insert(0, str(NOUNOU_CODE_DIR))

from peak_event_structure import (  # noqa: E402
    EventCatalog,
    N_MONTHS,
    POST_HOURS,
    STRUCTURE_COLUMNS,
    PatternStats,
    month_index,
    read_peak_labels,
    series_name,
)
from prepare_event_features import (  # noqa: E402
    CALENDAR_CATEGORIES,
    CATEGORIES_BY_GROUP,
    CHANNEL_MASKS,
    CHANNELS,
    DECLARED_CATEGORIES,
    FEATURE_COLUMNS as EVENT_FEATURE_COLUMNS,
    FEATURE_INDEX as EVENT_FEATURE_INDEX,
    HOUR_NS,
    REGIONS,
    EventVersion,
    local_timestamp,
)
from prepare_forecast_data import (  # noqa: E402
    HOUR,
    TIME_ZONE,
    WEEK_HOURS,
    TransactionHistory,
)
from prepare_hourly import build_hourly_panel  # noqa: E402
from prepare_volume_extra_features import (  # noqa: E402
    CAP_HOURS,
    YEAR_WEEKS,
    History,
    transaction_features,
)

from mohamed_lead1 import MohamedLead1Predictor  # noqa: E402

BASE_MODEL_VERSION = "nounou-jury-v2"
MODEL_VERSION = BASE_MODEL_VERSION
CHANNEL_INDEX_MAP = {ch: idx for idx, ch in enumerate(CHANNELS)}
MAX_KNOWN_UNTIL = 2**62
MIN_KNOWN_FROM = -(2**62)
REQUIRED_PACK_FILES = (
    "users.csv",
    "banks.csv",
    "transactions_hourly_train.csv",
    "calendar_events.csv",
    "declared_events.csv",
    "event_audit_log.csv",
    "peak_labels_train.csv",
)
RUNTIME_MODEL_ARTIFACTS = (
    "code/peak_event_structure.py",
    "code/prepare_event_features.py",
    "code/prepare_forecast_data.py",
    "code/prepare_hourly.py",
    "code/prepare_volume_extra_features.py",
    "models/peaks/peak_models.joblib",
    "models/volume/deploy.json",
    "models/volume/lightgbm_volume_v2_deploy.txt",
    "models/volume/lightgbm_volume_v2_deploy_q10.txt",
    "models/volume/lightgbm_volume_v2_deploy_q90.txt",
)

# Map app / English event category or mlEventType aliases back to Nounou's exact
# training category strings so both impact features and historical PatternStats align.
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

SCOPE_ALIASES: dict[str, set[str] | None] = {
    "national": None,  # None => all banks
    "centre": {"Centre"},
    "ouest": {"Ouest"},
    "est": {"Est"},
    "sud": {"Sud"},
    "littoral": {"Centre", "Ouest", "Est"},
    "grand sud": {"Sud"},
}


@dataclass(frozen=True)
class LiveEventMeta:
    event_id: str
    kind: str  # "cal" | "dec"
    category: str
    series: str
    category_code: int
    version: EventVersion


def resolve_student_pack_dir() -> Path:
    configured = os.environ.get("STUDENT_PACK_DIR", "").strip()
    candidates = [configured] if configured else [
        "/data/student_pack_devFest",
        str(SERVICE_DIR.parent.parent / "student_pack_devFest"),
        str(Path.cwd() / "student_pack_devFest"),
    ]
    rejected: list[str] = []
    for raw in candidates:
        if not raw:
            continue
        candidate = Path(raw).resolve()
        missing = [name for name in REQUIRED_PACK_FILES if not (candidate / name).is_file()]
        empty = [
            name for name in REQUIRED_PACK_FILES
            if (candidate / name).is_file() and (candidate / name).stat().st_size == 0
        ]
        if not missing and not empty:
            return candidate
        details = []
        if missing:
            details.append(f"missing: {', '.join(missing)}")
        if empty:
            details.append(f"empty: {', '.join(empty)}")
        rejected.append(f"{candidate} ({'; '.join(details)})")
        if configured:
            break
    raise FileNotFoundError(
        "Could not locate a complete student_pack_devFest input set. "
        "Required files: " + ", ".join(REQUIRED_PACK_FILES) + ". "
        + (
            "Checked: " + "; ".join(rejected)
            if rejected
            else "Set STUDENT_PACK_DIR or mount it at /data/student_pack_devFest."
        )
    )


def verify_runtime_model_artifacts(model_dir: Path) -> dict[str, Any]:
    """Verify the shipped inference files against their frozen SHA-256 manifest.

    The manifest also lists training and report files that are intentionally omitted
    from the service image, so only the required inference files must be present.
    Any listed file that is present is still checked for drift.
    """
    manifest_path = model_dir / "FROZEN_SHA256.txt"
    if not manifest_path.is_file():
        raise FileNotFoundError(f"Missing Nounou model integrity manifest: {manifest_path}")

    expected: dict[str, str] = {}
    lines = manifest_path.read_text(encoding="utf-8").splitlines()
    for line_number, line in enumerate(lines, start=1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        parts = line.split(maxsplit=1)
        if len(parts) != 2 or len(parts[0]) != 64:
            raise ValueError(f"Invalid SHA-256 manifest entry at {manifest_path.name}:{line_number}")
        try:
            bytes.fromhex(parts[0])
        except ValueError as exc:
            raise ValueError(f"Invalid SHA-256 digest at {manifest_path.name}:{line_number}") from exc
        relative = Path(parts[1].strip().replace("\\", "/"))
        if relative.is_absolute() or ".." in relative.parts:
            raise ValueError(f"Unsafe artifact path at {manifest_path.name}:{line_number}")
        key = relative.as_posix()
        if key in expected:
            raise ValueError(f"Duplicate artifact path in {manifest_path.name}: {key}")
        expected[key] = parts[0].lower()

    missing_manifest_entries = [name for name in RUNTIME_MODEL_ARTIFACTS if name not in expected]
    if missing_manifest_entries:
        raise ValueError(
            "Nounou SHA-256 manifest omits required inference files: "
            + ", ".join(missing_manifest_entries)
        )

    checked = 0
    for relative, digest in expected.items():
        path = model_dir / Path(relative)
        if not path.is_file():
            if relative in RUNTIME_MODEL_ARTIFACTS:
                raise FileNotFoundError(f"Missing Nounou inference artifact: {path}")
            continue
        hasher = hashlib.sha256()
        with path.open("rb") as artifact:
            for chunk in iter(lambda: artifact.read(1 << 20), b""):
                hasher.update(chunk)
        actual = hasher.hexdigest()
        if actual != digest:
            raise ValueError(
                f"SHA-256 mismatch for Nounou artifact {relative}: expected {digest}, got {actual}"
            )
        checked += 1

    return {"verified_files": checked, "required_files": len(RUNTIME_MODEL_ARTIFACTS)}


def _feature_group(column: str) -> str:
    """Exact copy of frozen explain_peaks_v2.feature_group + explain_local_peaks._feature_group."""
    if column in ("ev_best_rate", "ev_best_rate_coarse", "ev_best_rate_n"):
        return "Past label rate of the active event type"
    if column.startswith("ev_post_"):
        return "Hours just after an event (e.g. match end)"
    if column in (
        "ev_best_hours_since_start",
        "ev_best_hours_to_end",
        "ev_best_duration_h",
        "ev_best_frac_elapsed",
    ):
        return "Position inside the event window"
    if column.startswith("ev_"):
        return "Active event type, impact and overlap"
    if column.startswith("event_calendar_") and column.endswith("_payday_impact"):
        return "Payday and pension events"
    if column.startswith("event_calendar_"):
        return "Calendar event activity"
    if column.startswith("event_declared_"):
        return "Bank-declared events"
    if column in {"day_of_week", "hour_of_week", "hour_of_day"}:
        return "Weekday and time of day"
    if column in {"day_of_month", "month", "days_to_month_end"}:
        return "Monthly calendar patterns"
    if column == "usual_tx_count" or column.startswith("tx_count_target_lag_"):
        return "Typical weekly traffic"
    if column.startswith(("tx_count_", "observed_hours_")):
        return "Recent transaction history"
    if column in {"bank_id", "channel"}:
        return "Bank and payment channel"
    if column == "lead_hours":
        return "Forecast lead time"
    return "Other model inputs"


def _model_inputs(
    rows: pd.DataFrame,
    feature_columns: list[str],
    categories: dict[str, list[str]],
) -> pd.DataFrame:
    """Exact copy of frozen train_local_peaks.model_inputs (avoids top-level catboost import)."""
    columns: dict[str, Any] = {}
    for name in feature_columns:
        if name in categories:
            categorical = pd.Categorical(rows[name], categories=categories[name])
            if (categorical.codes < 0).any():
                raise ValueError(f"Missing or unknown category in {name}")
            columns[name] = categorical
        else:
            columns[name] = rows[name].to_numpy(dtype=np.float32, na_value=np.nan)
    return pd.DataFrame(columns, index=rows.index, copy=False)


def _peak_score_contributions(
    model: Any,
    inputs: pd.DataFrame,
    scores: np.ndarray,
    feature_count: int,
    threads: int = 1,
) -> tuple[np.ndarray, np.ndarray]:
    """Exact copy of frozen explain_local_peaks._score_contributions for LightGBM."""
    native = model.predict(inputs, pred_contrib=True, num_threads=threads)
    shap = np.asarray(native, dtype=np.float64)
    if shap.shape != (len(scores), feature_count + 1) or not np.isfinite(shap).all():
        raise ValueError("Expected finite binary TreeSHAP values with one reference column.")
    contributions, raw_reference = shap[:, :-1], shap[:, -1]
    raw_change = contributions.sum(axis=1)
    reference = expit(raw_reference)
    reconstructed = expit(raw_reference + raw_change)
    slope = np.divide(
        reconstructed - reference,
        raw_change,
        out=reference * (1.0 - reference),
        where=np.abs(raw_change) > 1e-9,
    )
    points = contributions * slope[:, None] * 100.0
    return reference, points


def _interpolate_conformal_shifts(leads: np.ndarray, shift_by_lead: dict[str, float]) -> np.ndarray:
    anchors = sorted((float(k), float(v)) for k, v in shift_by_lead.items())
    xs = np.array([a[0] for a in anchors], dtype=np.float64)
    ys = np.array([a[1] for a in anchors], dtype=np.float64)
    return np.interp(leads.astype(np.float64), xs, ys)


class NounouModelEngine:
    """Loaded once at startup; thread-safe read-only state per /predict call."""

    def __init__(self, data_dir: Path | None = None, model_dir: Path | None = None) -> None:
        started = perf_counter()
        self.data_dir = Path(data_dir) if data_dir else resolve_student_pack_dir()
        self.model_dir = Path(model_dir) if model_dir else NOUNOU_DIR
        self.artifact_verification = verify_runtime_model_artifacts(self.model_dir)

        # 1. Load volume models & metadata
        vol_dir = self.model_dir / "models" / "volume"
        self.volume_meta = json.loads((vol_dir / "deploy.json").read_text(encoding="utf-8"))
        self.volume_features: list[str] = list(self.volume_meta["feature_columns"])
        self.volume_cat_levels: dict[str, list[str]] = self.volume_meta["category_levels"]
        self.conformal_shifts: dict[str, float] = self.volume_meta["interval_80"][
            "conformal_log_shift_by_lead"
        ]
        self.booster_point = lgb.Booster(model_file=str(vol_dir / "lightgbm_volume_v2_deploy.txt"))
        self.booster_q10 = lgb.Booster(model_file=str(vol_dir / "lightgbm_volume_v2_deploy_q10.txt"))
        self.booster_q90 = lgb.Booster(model_file=str(vol_dir / "lightgbm_volume_v2_deploy_q90.txt"))

        # 2. Load peak classifier bundle
        peak_dir = self.model_dir / "models" / "peaks"
        self.peak_bundle: dict[str, Any] = joblib.load(peak_dir / "peak_models.joblib")
        self.peak_model = self.peak_bundle["models"]["lightgbm"]
        self.peak_features: list[str] = list(self.peak_bundle["feature_columns"])
        self.peak_categories: dict[str, list[str]] = self.peak_bundle["categories"]
        self.peak_threshold = float(self.peak_bundle["fallback_thresholds"]["lightgbm"])
        self.peak_thresholds_by_lead: dict[int, float] = {
            int(k): float(v) for k, v in self.peak_bundle["thresholds"]["lightgbm"].items()
        }
        self.peak_feature_groups: dict[str, list[int]] = {}
        for idx, col in enumerate(self.peak_features):
            self.peak_feature_groups.setdefault(_feature_group(col), []).append(idx)

        # 3. Build hourly transaction history once from read-only student pack
        panel, self.hourly_quality = build_hourly_panel(self.data_dir)
        self.tx_history = TransactionHistory(panel)
        self.extra_history = History(panel)
        self.origin_hour = self.tx_history.hours[0]
        self.last_observed_hour = self.tx_history.hours[-1]
        self.series_index_map: dict[tuple[str, str], int] = {
            (str(b), str(c)): idx
            for idx, (b, c) in enumerate(zip(self.tx_history.banks, self.tx_history.channels))
        }
        expected_series = {
            (bank_id, channel)
            for bank_id in ("BNK_01", "BNK_02", "BNK_03", "BNK_04", "BNK_05")
            for channel in CHANNELS
        }
        missing_series = sorted(expected_series - self.series_index_map.keys())
        if missing_series:
            preview = ", ".join(f"{bank}/{channel}" for bank, channel in missing_series[:5])
            raise ValueError(
                "student_pack_devFest does not contain all model bank/channel series; "
                f"missing {len(missing_series)} (first: {preview})."
            )

        # 4. Launch dates per (bank_id, channel)
        banks_table = pd.read_csv(self.data_dir / "banks.csv", dtype=str, keep_default_na=False)
        self.launch_ns: dict[tuple[str, str], int] = {}
        for row in banks_table.to_dict("records"):
            for channel in CHANNEL_MASKS:
                ts = pd.Timestamp(row[f"launch_{channel}"]).tz_convert(TIME_ZONE)
                self.launch_ns[(row["bank_id"], channel)] = int(ts.value)

        # 5. Historical event catalog + peak label pattern stats
        self.catalog = EventCatalog(self.data_dir)
        self.pattern_stats = PatternStats(
            self.catalog,
            read_peak_labels(self.data_dir / "peak_labels_train.csv"),
        )
        self.bank_masks: dict[str, int] = dict(self.catalog.bank_masks)
        self.all_banks_mask: int = sum(self.bank_masks.values())
        self.bank_regions: dict[str, set[str]] = dict(self.catalog._bank_regions)

        # Precompute static arrays for historical catalog versions so per-request slicing is instant
        hist_versions = self.catalog.versions
        hist_names = [EVENT_FEATURE_COLUMNS[v.impact_column] for v in hist_versions]
        self._hist_versions = hist_versions
        self._hist_meta = self.catalog.meta
        self._hist_stop = np.array([v.stop for v in hist_versions], dtype=np.int64)
        self._hist_maintenance = np.array(["planned_maintenance" in n for n in hist_names], dtype=bool)
        self._hist_payday = np.array(["payday" in n for n in hist_names], dtype=bool)
        self._hist_holiday = np.array(
            [("religious_holiday" in n) or ("national_holiday" in n) for n in hist_names],
            dtype=bool,
        )

        self.load_seconds = round(perf_counter() - started, 2)

        # 6. Optional hybrid lead-1 layer (Mohamed plain seasonal log-AR + lead-1 event effects
        #    with calibrated 80% uncertainty range). Enabled only when ML_HYBRID_LEAD1_ENABLED=true
        #    AND SHA-256 manifest + golden_cases.json verification + 80% calibration all pass.
        self.mohamed_lead1: MohamedLead1Predictor | None = None
        self.golden_report: dict[str, Any] | None = None
        self.hybrid_lead1_enabled: bool = False
        self.hybrid_lead1_status: str = "disabled_by_flag"

        want_hybrid = os.environ.get("ML_HYBRID_LEAD1_ENABLED", "false").strip().lower() in {
            "1",
            "true",
            "yes",
            "on",
        }
        try:
            predictor = MohamedLead1Predictor()
            self.golden_report = predictor.verify_golden_cases(
                counts_matrix=self.tx_history.counts,
                origin_hour=self.origin_hour,
                series_index_map=self.series_index_map,
            )
            self.mohamed_lead1 = predictor
            if want_hybrid:
                self.hybrid_lead1_enabled = True
                self.hybrid_lead1_status = "enabled_verified"
            else:
                self.hybrid_lead1_status = "ready_disabled_by_flag"
        except Exception as exc:
            self.hybrid_lead1_enabled = False
            self.hybrid_lead1_status = f"unavailable: {exc}"
            if want_hybrid:
                raise RuntimeError(
                    "ML_HYBRID_LEAD1_ENABLED=true but the Mohamed lead-1 artifact or golden-case "
                    f"verification failed: {exc}"
                ) from exc

        self.active_model_version = (
            f"{BASE_MODEL_VERSION}+{self.mohamed_lead1.release_id}"
            if self.hybrid_lead1_enabled and self.mohamed_lead1 is not None
            else BASE_MODEL_VERSION
        )

    def model_versions_metadata(self) -> dict[str, Any]:
        if self.hybrid_lead1_enabled and self.mohamed_lead1 is not None:
            return {
                "combined_version": self.active_model_version,
                "hybrid_lead1_enabled": True,
                "lead_1_count": {
                    "version": self.mohamed_lead1.release_id,
                    "source_commit": self.mohamed_lead1.source_commit,
                    "method": "plain seasonal log-AR + lead-1 event adjustment",
                    "interval_level": 0.8,
                    "october_holdout_80_coverage": self.mohamed_lead1.calibration_80[
                        "october_holdout_validation"
                    ]["selected_coverage"],
                },
                "leads_2_to_168_count": {
                    "version": BASE_MODEL_VERSION,
                    "source_commit": "c437924",
                    "method": "LightGBM Tweedie + conformal 80% quantiles",
                    "interval_level": 0.8,
                },
                "peaks_all_hours": {
                    "version": BASE_MODEL_VERSION,
                    "source_commit": "c437924",
                    "method": "LightGBM peak classifier + grouped TreeSHAP",
                    "threshold": self.peak_threshold,
                },
            }
        return {
            "combined_version": BASE_MODEL_VERSION,
            "hybrid_lead1_enabled": False,
            "lead_1_count": {
                "version": BASE_MODEL_VERSION,
                "source_commit": "c437924",
                "method": "LightGBM Tweedie + conformal 80% quantiles",
                "interval_level": 0.8,
            },
            "leads_2_to_168_count": {
                "version": BASE_MODEL_VERSION,
                "source_commit": "c437924",
                "method": "LightGBM Tweedie + conformal 80% quantiles",
                "interval_level": 0.8,
            },
            "peaks_all_hours": {
                "version": BASE_MODEL_VERSION,
                "source_commit": "c437924",
                "method": "LightGBM peak classifier + grouped TreeSHAP",
                "threshold": self.peak_threshold,
            },
        }

    def _resolve_scope_mask(self, kind: str, bank_id: str | None, scope: str | None) -> int:
        if kind == "dec":
            if bank_id and bank_id in self.bank_masks:
                return self.bank_masks[bank_id]
            return self.all_banks_mask
        raw_scope = (scope or "national").strip()
        if not raw_scope or raw_scope.lower() == "national":
            return self.all_banks_mask
        if raw_scope in REGIONS:
            regions = REGIONS[raw_scope]
        else:
            regions = SCOPE_ALIASES.get(raw_scope.lower())
            if regions is None:
                # Try substring match against canonical region names
                matched = {r for r in ("Centre", "Ouest", "Est", "Sud") if r.lower() in raw_scope.lower()}
                if not matched:
                    return self.all_banks_mask
                regions = matched
        mask = sum(
            self.bank_masks[bid]
            for bid, b_regions in self.bank_regions.items()
            if b_regions & regions
        )
        return mask or self.all_banks_mask

    def _normalize_category(self, kind: str, raw_type: str | None) -> str:
        raw = (raw_type or "").strip()
        if kind == "cal":
            if raw in CALENDAR_CATEGORIES:
                return raw
            return CALENDAR_TYPE_ALIASES.get(raw.lower(), raw or "other")
        if raw in DECLARED_CATEGORIES:
            return raw
        return DECLARED_TYPE_ALIASES.get(raw.lower(), raw or "other")

    def _compile_live_events(self, eligible_events: list[dict[str, Any]]) -> list[LiveEventMeta]:
        compiled: list[LiveEventMeta] = []
        for ev in eligible_events:
            source = str(ev.get("source") or "declared").strip().lower()
            confidence = str(ev.get("confidence") or "confirmed").strip().lower()
            if source == "calendar":
                if confidence == "proposed":
                    continue
                kind = "cal"
                group = "calendar_estimated" if confidence == "estimated" else "calendar_confirmed"
            else:
                kind = "dec"
                group = "declared"

            start_ts = local_timestamp(ev["start"])
            stop_ts = local_timestamp(ev["end"])
            if stop_ts <= start_ts:
                continue
            if (
                kind == "cal"
                and start_ts == start_ts.normalize()
                and stop_ts == (stop_ts.normalize() + 23 * HOUR)
            ):
                stop_ts += HOUR

            category = self._normalize_category(kind, ev.get("type"))
            cat_slug = CATEGORIES_BY_GROUP[group].get(category, "other")
            impact = int(ev.get("impact") or 2)
            impact = max(1, min(3, impact))

            raw_channels = ev.get("channels") or []
            channel_mask = 0
            for ch in raw_channels:
                ch_upper = str(ch).strip().upper()
                if ch_upper in CHANNEL_MASKS:
                    channel_mask |= CHANNEL_MASKS[ch_upper]
            if channel_mask == 0:
                continue

            bank_id = ev.get("bank_id")
            bank_mask = self._resolve_scope_mask(kind, bank_id, ev.get("scope"))

            eligible_at = ev.get("eligible_at")
            # The API adapter aligns current snapshots to the model's hourly issue clock.
            # Keep direct /predict calls point-in-time: future versions are excluded below.
            known_from = int(local_timestamp(eligible_at).value) if eligible_at else MIN_KNOWN_FROM

            version = EventVersion(
                start=int(start_ts.value),
                stop=int(stop_ts.value),
                known_from=known_from,
                known_until=MAX_KNOWN_UNTIL,
                bank_mask=bank_mask,
                channel_mask=channel_mask,
                count_column=EVENT_FEATURE_INDEX[f"event_{group}_count"],
                impact_column=EVENT_FEATURE_INDEX[f"event_{group}_{cat_slug}_impact"],
                impact=impact,
            )

            title = str(ev.get("title") or category)
            if kind == "cal":
                ser = series_name("calendar_event", {"title": title})
            else:
                ser = series_name(
                    "declared_event",
                    {"bank_id": bank_id or "", "event_type": category},
                )
            cat_code = self.catalog.category_codes.get((kind, category), -1)
            compiled.append(
                LiveEventMeta(
                    event_id=str(ev.get("id") or ""),
                    kind=kind,
                    category=category,
                    series=ser,
                    category_code=cat_code,
                    version=version,
                )
            )
        return compiled

    def _build_combined_event_arrays(
        self,
        forecast_start_ns: int,
        live_events: list[LiveEventMeta],
    ) -> tuple[list[EventVersion], np.ndarray, np.ndarray, np.ndarray, list[dict[str, Any]]]:
        """Historical CSV events that ended <= forecast_start + live API eligible_events."""
        keep_hist = np.flatnonzero(self._hist_stop <= forecast_start_ns)
        versions: list[EventVersion] = [self._hist_versions[i] for i in keep_hist]
        maint = [bool(self._hist_maintenance[i]) for i in keep_hist]
        payday = [bool(self._hist_payday[i]) for i in keep_hist]
        holiday = [bool(self._hist_holiday[i]) for i in keep_hist]
        meta_entries: list[dict[str, Any]] = [
            {"source": "hist", "hist_idx": int(i)} for i in keep_hist
        ]

        for live in live_events:
            v = live.version
            col_name = EVENT_FEATURE_COLUMNS[v.impact_column]
            versions.append(v)
            maint.append("planned_maintenance" in col_name)
            payday.append("payday" in col_name)
            holiday.append(("religious_holiday" in col_name) or ("national_holiday" in col_name))
            meta_entries.append({"source": "live", "live": live})

        return (
            versions,
            np.asarray(maint, dtype=bool),
            np.asarray(payday, dtype=bool),
            np.asarray(holiday, dtype=bool),
            meta_entries,
        )

    def _compute_event_group_features(
        self,
        versions: list[EventVersion],
        target_ns: np.ndarray,
        origin_ns: np.ndarray,
        bank_mask: int,
        channel_mask: int,
    ) -> np.ndarray:
        n = len(target_ns)
        features = np.zeros((n, len(EVENT_FEATURE_COLUMNS)), dtype=np.float32)
        if n == 0:
            return features
        for ev in versions:
            if (bank_mask & ev.bank_mask) == 0 or (channel_mask & ev.channel_mask) == 0:
                continue
            first = int(np.searchsorted(target_ns, ev.start - HOUR_NS, side="right"))
            last = int(np.searchsorted(target_ns, ev.stop, side="left"))
            if first >= last:
                continue
            hours = target_ns[first:last]
            origins = origin_ns[first:last]
            matches = (origins >= ev.known_from) & (origins < ev.known_until)
            if not matches.any():
                continue
            pos = np.arange(first, last)[matches]
            h = hours[matches]
            overlap = np.minimum(h + HOUR_NS, ev.stop) - np.maximum(h, ev.start)
            features[pos, ev.count_column] += 1.0
            features[pos, ev.impact_column] += (ev.impact * overlap / HOUR_NS).astype(np.float32)
        return features

    def _compute_event_extra_features(
        self,
        versions: list[EventVersion],
        maint: np.ndarray,
        payday: np.ndarray,
        holiday: np.ndarray,
        target_ns: np.ndarray,
        origin_ns: np.ndarray,
        bank_mask: int,
        channel_mask: int,
    ) -> dict[str, np.ndarray]:
        n = len(target_ns)
        nan = lambda: np.full(n, np.nan, dtype=np.float32)
        out: dict[str, np.ndarray] = {
            "event_active_n": np.zeros(n, dtype=np.float32),
            "event_max_impact": np.zeros(n, dtype=np.float32),
            "event_hours_since_start": nan(),
            "event_hours_to_end": nan(),
            "event_duration_hours": nan(),
            "event_frac_elapsed": nan(),
            "payday_hours_since_start": nan(),
            "payday_frac_elapsed": nan(),
            "holiday_hours_since_start": nan(),
            "event_hours_to_next_start": np.full(n, CAP_HOURS, dtype=np.float32),
            "event_next_impact": np.zeros(n, dtype=np.float32),
            "holiday_hours_to_next_start": np.full(n, CAP_HOURS, dtype=np.float32),
            "event_hours_since_last_end": np.full(n, CAP_HOURS, dtype=np.float32),
            "event_last_impact": np.zeros(n, dtype=np.float32),
        }
        best_impact = np.full(n, -1.0, dtype=np.float32)
        cap_ns = int(CAP_HOURS * HOUR_NS)

        # Pre-filter versions matching this series (bank_id, channel)
        matching = [
            i
            for i, ev in enumerate(versions)
            if (bank_mask & ev.bank_mask) != 0 and (channel_mask & ev.channel_mask) != 0
        ]

        for i in matching:
            if maint[i]:
                continue
            ev = versions[i]
            # Active: start - HOUR_NS + 1 <= target < stop
            f1 = int(np.searchsorted(target_ns, ev.start - HOUR_NS + 1, side="left"))
            l1 = int(np.searchsorted(target_ns, ev.stop, side="left"))
            if f1 < l1:
                m = (origin_ns[f1:l1] >= ev.known_from) & (origin_ns[f1:l1] < ev.known_until)
                if m.any():
                    rows = np.arange(f1, l1)[m]
                    hours = target_ns[rows]
                    since = (hours - ev.start) / HOUR_NS
                    to_end = (ev.stop - hours) / HOUR_NS
                    duration = (ev.stop - ev.start) / HOUR_NS
                    imp = float(ev.impact)
                    out["event_active_n"][rows] += 1.0
                    out["event_max_impact"][rows] = np.maximum(out["event_max_impact"][rows], imp)
                    better = imp > best_impact[rows]
                    sel = rows[better]
                    best_impact[sel] = imp
                    out["event_hours_since_start"][sel] = since[better]
                    out["event_hours_to_end"][sel] = to_end[better]
                    out["event_duration_hours"][sel] = duration
                    out["event_frac_elapsed"][sel] = np.clip(since[better] / max(duration, 1e-6), 0.0, 1.0)
                    if payday[i]:
                        cur = out["payday_hours_since_start"][rows]
                        keep = np.isnan(cur) | (since < cur)
                        out["payday_hours_since_start"][rows[keep]] = since[keep]
                        out["payday_frac_elapsed"][rows[keep]] = np.clip(
                            since[keep] / max(duration, 1e-6), 0.0, 1.0
                        )
                    if holiday[i]:
                        cur = out["holiday_hours_since_start"][rows]
                        keep = np.isnan(cur) | (since < cur)
                        out["holiday_hours_since_start"][rows[keep]] = since[keep]

            # Upcoming: start - cap <= target < start
            f2 = int(np.searchsorted(target_ns, ev.start - cap_ns, side="left"))
            l2 = int(np.searchsorted(target_ns, ev.start, side="left"))
            if f2 < l2:
                m = (origin_ns[f2:l2] >= ev.known_from) & (origin_ns[f2:l2] < ev.known_until)
                if m.any():
                    rows = np.arange(f2, l2)[m]
                    ahead = (ev.start - target_ns[rows]) / HOUR_NS
                    closer = ahead < out["event_hours_to_next_start"][rows]
                    out["event_hours_to_next_start"][rows[closer]] = ahead[closer]
                    out["event_next_impact"][rows[closer]] = float(ev.impact)
                    if holiday[i]:
                        h_closer = ahead < out["holiday_hours_to_next_start"][rows]
                        out["holiday_hours_to_next_start"][rows[h_closer]] = ahead[h_closer]

            # Recently ended: stop <= target < stop + cap
            f3 = int(np.searchsorted(target_ns, ev.stop, side="left"))
            l3 = int(np.searchsorted(target_ns, ev.stop + cap_ns, side="left"))
            if f3 < l3:
                m = (origin_ns[f3:l3] >= ev.known_from) & (origin_ns[f3:l3] < ev.known_until)
                if m.any():
                    rows = np.arange(f3, l3)[m]
                    after = (target_ns[rows] - ev.stop) / HOUR_NS
                    closer = after < out["event_hours_since_last_end"][rows]
                    out["event_hours_since_last_end"][rows[closer]] = after[closer]
                    out["event_last_impact"][rows[closer]] = float(ev.impact)

        def impact_at(query_ns: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
            pos_arr = np.zeros(n, dtype=np.float32)
            maint_arr = np.zeros(n, dtype=np.float32)
            order = np.argsort(query_ns, kind="stable")
            sorted_q = query_ns[order]
            for i in matching:
                ev = versions[i]
                f = int(np.searchsorted(sorted_q, ev.start - HOUR_NS + 1, side="left"))
                l = int(np.searchsorted(sorted_q, ev.stop, side="left"))
                if f >= l:
                    continue
                rows = order[f:l]
                m = (origin_ns[rows] >= ev.known_from) & (origin_ns[rows] < ev.known_until)
                if not m.any():
                    continue
                rows = rows[m]
                hours = query_ns[rows]
                overlap = np.minimum(hours + HOUR_NS, ev.stop) - np.maximum(hours, ev.start)
                val = (ev.impact * overlap / HOUR_NS).astype(np.float32)
                if maint[i]:
                    maint_arr[rows] += val
                else:
                    pos_arr[rows] += val
            return pos_arr, maint_arr

        for label, offset in (
            ("lag168", WEEK_HOURS),
            ("lag336", 2 * WEEK_HOURS),
            ("last_year", YEAR_WEEKS * WEEK_HOURS),
        ):
            pos_imp, maint_imp = impact_at(target_ns - offset * HOUR_NS)
            out[f"event_impact_at_{label}"] = pos_imp
            out[f"maintenance_impact_at_{label}"] = maint_imp
        pos_imp, maint_imp = impact_at(origin_ns - HOUR_NS)
        out["event_impact_at_last_hour"] = pos_imp
        out["maintenance_impact_at_last_hour"] = maint_imp
        return out

    def _lookup_pattern_rates(
        self,
        meta_entry: dict[str, Any],
        ev: EventVersion,
        channel_idx: int,
        channel_name: str,
        months: np.ndarray,
        *,
        post: bool = False,
    ) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, int]:
        """Return (rate, pattern_prior, series_n, coarse_rate, pattern_count, category_code)."""
        stats = self.pattern_stats
        if meta_entry["source"] == "hist":
            h_idx = meta_entry["hist_idx"]
            key = int(stats.key_of[h_idx, channel_idx])
            coarse = int(stats.coarse_of[h_idx, channel_idx])
            ser = int(stats.series_of[h_idx, channel_idx])
            cat_code = int(self._hist_meta.at[h_idx, "category_code"])
        else:
            live: LiveEventMeta = meta_entry["live"]
            key = int(stats.keys.get((live.kind, live.category, ev.impact, channel_name), -1))
            coarse = int(stats.coarse.get((live.kind, live.category, channel_name), -1))
            ser = int(stats.series.get((live.series, channel_name), -1))
            cat_code = int(live.category_code)

        m = months
        default_prior = 0.05 if post else 0.30
        if key >= 0:
            prior = (stats.rate_post if post else stats.rate_in)[key, m].astype(np.float32)
            pat_count = stats.count[key, m].astype(np.float32)
        elif coarse >= 0 and not post:
            prior = stats.rate_in_coarse[coarse, m].astype(np.float32)
            pat_count = np.zeros(len(m), dtype=np.float32)
        else:
            prior = np.full(len(m), default_prior, dtype=np.float32)
            pat_count = np.zeros(len(m), dtype=np.float32)

        coarse_rate = (
            stats.rate_in_coarse[coarse, m].astype(np.float32)
            if coarse >= 0
            else prior.copy()
        )

        if ser >= 0:
            hits = (stats.series_post if post else stats.series_in)[ser, m].astype(np.float32)
            ser_n = stats.series_n[ser, m].astype(np.float32)
            rate = ((hits + 1.0 * prior) / (ser_n + 1.0)).astype(np.float32)
        else:
            ser_n = np.zeros(len(m), dtype=np.float32)
            rate = prior.copy()

        return rate, prior, ser_n, coarse_rate, pat_count, cat_code

    def _compute_peak_structure_features(
        self,
        versions: list[EventVersion],
        meta_entries: list[dict[str, Any]],
        target_ns: np.ndarray,
        origin_ns: np.ndarray,
        bank_mask: int,
        channel_mask: int,
        channel_name: str,
    ) -> dict[str, np.ndarray]:
        n = len(target_ns)
        out = {name: np.full(n, np.nan, dtype=np.float32) for name in STRUCTURE_COLUMNS}
        out["ev_active_n"][:] = 0.0
        out["ev_active_max_impact"][:] = 0.0
        out["ev_best_rate"][:] = 0.0
        out["ev_post_rate"][:] = 0.0
        if n == 0:
            return out

        months = np.clip(month_index(origin_ns), 0, N_MONTHS - 1)
        channel_idx = CHANNEL_INDEX_MAP[channel_name]
        best_rate = np.full(n, -1.0, dtype=np.float32)
        post_rate = np.full(n, -1.0, dtype=np.float32)

        for ev, meta_entry in zip(versions, meta_entries):
            if (bank_mask & ev.bank_mask) == 0 or (channel_mask & ev.channel_mask) == 0:
                continue
            first = int(np.searchsorted(target_ns, ev.start - HOUR_NS, side="right"))
            last = int(np.searchsorted(target_ns, ev.stop + POST_HOURS * HOUR_NS, side="left"))
            if first >= last:
                continue
            keep = (origin_ns[first:last] >= ev.known_from) & (origin_ns[first:last] < ev.known_until)
            if not keep.any():
                continue
            positions = np.arange(first, last)[keep]
            hours = target_ns[positions]
            inside = hours < ev.stop

            pos_in = positions[inside]
            if len(pos_in):
                m_in = months[pos_in]
                h_in = hours[inside]
                rate, pattern, ser_n, coarse_rate, pat_count, cat_code = self._lookup_pattern_rates(
                    meta_entry, ev, channel_idx, channel_name, m_in, post=False
                )
                out["ev_active_n"][pos_in] += 1.0
                out["ev_active_max_impact"][pos_in] = np.maximum(
                    out["ev_active_max_impact"][pos_in], float(ev.impact)
                )
                better = rate > best_rate[pos_in]
                sel = pos_in[better]
                best_rate[sel] = rate[better]
                out["ev_best_rate"][sel] = rate[better]
                out["ev_best_rate_coarse"][sel] = coarse_rate[better]
                out["ev_best_rate_n"][sel] = pat_count[better]
                out["ev_best_rate_pattern"][sel] = pattern[better]
                out["ev_best_series_n"][sel] = ser_n[better]
                out["ev_best_impact"][sel] = float(ev.impact)
                out["ev_best_category"][sel] = float(cat_code)
                duration = (ev.stop - ev.start) / HOUR_NS
                since = (h_in[better] - ev.start) / HOUR_NS
                out["ev_best_hours_since_start"][sel] = since
                out["ev_best_hours_to_end"][sel] = (ev.stop - h_in[better]) / HOUR_NS
                out["ev_best_duration_h"][sel] = duration
                out["ev_best_frac_elapsed"][sel] = np.clip(since / max(duration, 1e-6), 0.0, 1.0)

            after = ~inside
            pos_post = positions[after]
            if len(pos_post):
                m_post = months[pos_post]
                rate, _, _, _, _, cat_code = self._lookup_pattern_rates(
                    meta_entry, ev, channel_idx, channel_name, m_post, post=True
                )
                better = rate > post_rate[pos_post]
                sel = pos_post[better]
                post_rate[sel] = rate[better]
                out["ev_post_rate"][sel] = rate[better]
                out["ev_post_hours_since_end"][sel] = (hours[after][better] - ev.stop) / HOUR_NS
                out["ev_post_category"][sel] = float(cat_code)

        return out

    def predict(
        self,
        *,
        bank_id: str,
        channel: str,
        issued_at: str,
        forecast_start: str,
        horizon_hours: int,
        eligible_events: list[dict[str, Any]],
    ) -> dict[str, Any]:
        if (bank_id, channel) not in self.series_index_map:
            raise ValueError(f"Unknown bank/channel series: {bank_id}/{channel}")
        if horizon_hours < 1 or horizon_hours > 336:
            raise ValueError(f"horizon_hours must be between 1 and 336, got {horizon_hours}")

        issued_ts = local_timestamp(issued_at).floor("h")
        start_ts = local_timestamp(forecast_start).floor("h")
        target_times = pd.date_range(start_ts, periods=horizon_hours, freq="h", tz=TIME_ZONE)

        n = len(target_times)
        series_idx = self.series_index_map[(bank_id, channel)]
        series_arr = np.full(n, series_idx, dtype=np.int64)

        raw_issue_pos = int((issued_ts - self.origin_hour) // HOUR)
        target_pos = ((target_times - self.origin_hour) // HOUR).to_numpy(dtype=np.int64)
        raw_lead = (target_pos - raw_issue_pos) + 1
        # Clamp lead to [1, 168] for model inputs & keep issue_pos consistent with
        # transaction_features' lag safety check (future cells in counts are NaN anyway).
        lead = np.clip(raw_lead, 1, WEEK_HOURS).astype(np.int64)
        issue_pos = np.full(n, raw_issue_pos, dtype=np.int64)
        # If forecast window extends beyond issued_at + 168h (e.g. long what-if sim),
        # advance effective_issue_pos only so target - 168 <= last; future cells are NaN.
        effective_issue_pos = np.maximum(issue_pos, target_pos - (WEEK_HOURS - 1))
        last_completed = effective_issue_pos - 1

        # 1. Base transaction & calendar features (matching TransactionHistory.rows_for_lead)
        hist = self.extra_history
        same_hour_lags = np.column_stack(
            [hist.at(hist.counts, target_pos - k * WEEK_HOURS, series_arr) for k in range(1, 5)]
        )
        has_weekly = np.isfinite(same_hour_lags).any(axis=1)
        usual_count = np.full(n, np.nan, dtype=np.float32)
        if has_weekly.any():
            usual_count[has_weekly] = np.nanmedian(same_hour_lags[has_weekly], axis=1)

        base_cols: dict[str, Any] = {
            "issued_at": pd.DatetimeIndex([issued_ts] * n),
            "timestamp_hour": target_times,
            "lead_hours": lead.astype(np.int16),
            "bank_id": np.full(n, bank_id, dtype=object),
            "channel": np.full(n, channel, dtype=object),
            "hour_of_day": target_times.hour.to_numpy(dtype=np.int8),
            "day_of_week": target_times.dayofweek.to_numpy(dtype=np.int8),
            "day_of_month": target_times.day.to_numpy(dtype=np.int8),
            "month": target_times.month.to_numpy(dtype=np.int8),
            "hour_of_week": (target_times.dayofweek * 24 + target_times.hour).to_numpy(dtype=np.int16),
            "days_to_month_end": (target_times.days_in_month - target_times.day).to_numpy(dtype=np.int8),
            "tx_count_last_completed_hour": hist.at(hist.counts, last_completed, series_arr).astype(np.float32),
            "usual_tx_count": usual_count,
            "tx_count_mean_last_24h": hist.at(
                self.tx_history.recent_means[24], last_completed, series_arr
            ).astype(np.float32),
            "observed_hours_last_24h": np.nan_to_num(
                hist.at(self.tx_history.recent_observations[24].astype(np.float64), last_completed, series_arr),
                nan=0.0,
            ).astype(np.float32),
            "tx_count_mean_last_168h": hist.at(
                self.tx_history.recent_means[WEEK_HOURS], last_completed, series_arr
            ).astype(np.float32),
            "observed_hours_last_168h": np.nan_to_num(
                hist.at(
                    self.tx_history.recent_observations[WEEK_HOURS].astype(np.float64),
                    last_completed,
                    series_arr,
                ),
                nan=0.0,
            ).astype(np.float32),
            "tx_count_target_lag_168h": same_hour_lags[:, 0].astype(np.float32),
            "tx_count_target_lag_336h": same_hour_lags[:, 1].astype(np.float32),
            "tx_count_target_lag_504h": same_hour_lags[:, 2].astype(np.float32),
            "tx_count_target_lag_672h": same_hour_lags[:, 3].astype(np.float32),
        }

        # 2. Volume extra transaction features (reusing frozen transaction_features directly)
        target_ns = target_times.as_unit("ns").asi8
        origin_ns = np.full(n, int(issued_ts.value), dtype=np.int64)
        age_days = ((target_ns - self.launch_ns[(bank_id, channel)]) / (24.0 * HOUR_NS)).astype(np.float32)
        tx_extra = transaction_features(
            self.extra_history,
            effective_issue_pos,
            target_pos,
            series_arr,
            lead,
            age_days,
        )

        # 3. Compile live API events + combine with prior historical CSV events
        bank_mask = self.bank_masks[bank_id]
        channel_mask = CHANNEL_MASKS[channel]
        live_events = self._compile_live_events(eligible_events)
        versions, maint, payday, holiday, meta_entries = self._build_combined_event_arrays(
            int(start_ts.value), live_events
        )

        # 4. Event group features (31 cols), volume extra event features (22 cols), peak structure (16 cols)
        ev_group_matrix = self._compute_event_group_features(
            versions, target_ns, origin_ns, bank_mask, channel_mask
        )
        ev_extra = self._compute_event_extra_features(
            versions, maint, payday, holiday, target_ns, origin_ns, bank_mask, channel_mask
        )
        peak_struct = self._compute_peak_structure_features(
            versions, meta_entries, target_ns, origin_ns, bank_mask, channel_mask, channel
        )

        # Assemble unified feature frame
        frame_dict: dict[str, Any] = {**base_cols, **tx_extra, **ev_extra, **peak_struct}
        for col_idx, col_name in enumerate(EVENT_FEATURE_COLUMNS):
            frame_dict[col_name] = ev_group_matrix[:, col_idx]
        frame = pd.DataFrame(frame_dict)

        # 5. Score volume model (point + conformal 80% interval, exact deploy.json formula)
        x_vol = np.empty((n, len(self.volume_features)), dtype=np.float32)
        for col_idx, col_name in enumerate(self.volume_features):
            if col_name in self.volume_cat_levels:
                x_vol[:, col_idx] = pd.Categorical(
                    frame[col_name], categories=self.volume_cat_levels[col_name]
                ).codes.astype(np.float32)
            else:
                x_vol[:, col_idx] = frame[col_name].to_numpy(dtype=np.float32, na_value=np.nan)

        point_pred = np.maximum(np.exp(self.booster_point.predict(x_vol, raw_score=True)), 0.0)
        q10_pred = self.booster_q10.predict(x_vol)
        q90_pred = self.booster_q90.predict(x_vol)
        shifts = _interpolate_conformal_shifts(lead, self.conformal_shifts)
        lower_pred = np.maximum(
            np.expm1(np.log1p(np.maximum(np.minimum(q10_pred, point_pred), 0.0)) - shifts),
            0.0,
        )
        upper_pred = np.expm1(np.log1p(np.maximum(q90_pred, point_pred)) + shifts)

        # 6. Score peak classifier + grouped TreeSHAP drivers on flagged peaks
        peak_inputs = _model_inputs(frame, self.peak_features, self.peak_categories)
        peak_scores = np.asarray(
            self.peak_model.predict_proba(peak_inputs, num_threads=1)[:, 1], dtype=np.float64
        )
        thresholds = np.array(
            [self.peak_thresholds_by_lead.get(int(l), self.peak_threshold) for l in lead],
            dtype=np.float64,
        )
        is_peak = peak_scores >= thresholds

        drivers_by_pos: dict[int, list[dict[str, Any]]] = {}
        peak_indices = np.flatnonzero(is_peak)
        if len(peak_indices) > 0:
            _, contrib_points = _peak_score_contributions(
                self.peak_model,
                peak_inputs.iloc[peak_indices],
                peak_scores[peak_indices],
                len(self.peak_features),
                threads=1,
            )
            for local_i, row_pos in enumerate(peak_indices):
                grouped = []
                for g_name, col_indices in self.peak_feature_groups.items():
                    pts = float(contrib_points[local_i, col_indices].sum())
                    grouped.append({"name": g_name, "points": round(pts, 1)})
                grouped.sort(key=lambda d: -abs(d["points"]))
                drivers_by_pos[int(row_pos)] = grouped[:3]

        # 7. Format response rows matching HttpMlForecastEngine contract
        #    When hybrid_lead1_enabled is True, lead 1 (target_pos == raw_issue_pos) uses
        #    Mohamed's plain seasonal log-AR + lead-1 event adjustment + calibrated 80% bounds,
        #    while leads 2-168 use Nounou's count model and ALL hours 1-168 keep Nounou's
        #    peak classifier at 0.30. Because 1h, 24h, and 7d views all read this same run,
        #    bucket 1 is guaranteed identical across all horizons and both sides of every
        #    with-event/without-event comparison use the exact same model and issue time.
        usual_fallback = np.where(np.isfinite(usual_count), usual_count, point_pred)
        forecasts = []
        for i in range(n):
            pt_val = float(point_pred[i])
            low_val = float(lower_pred[i])
            high_val = float(upper_pred[i])

            if (
                self.hybrid_lead1_enabled
                and self.mohamed_lead1 is not None
                and int(target_pos[i]) == raw_issue_pos
            ):
                m1 = self.mohamed_lead1.predict_lead1(
                    bank_id=bank_id,
                    channel=channel,
                    target_ts=target_times[i],
                    issued_ts=issued_ts,
                    counts_matrix=self.tx_history.counts,
                    origin_hour=self.origin_hour,
                    series_idx=series_idx,
                    eligible_events=eligible_events,
                )
                pt_val = m1.forecast_tx_count
                low_val = m1.lower_tx_count
                high_val = m1.upper_tx_count

            forecasts.append(
                {
                    "timestamp_hour": target_times[i].isoformat(),
                    "lead_hour": int(i + 1),
                    "forecast_tx_count": round(pt_val, 2),
                    "lower_tx_count": round(low_val, 2),
                    "upper_tx_count": round(high_val, 2),
                    "interval_level": 0.8,
                    "usual_tx_count": round(float(usual_fallback[i]), 2),
                    "peak_score": round(float(peak_scores[i]), 4),
                    "peak_threshold": round(float(thresholds[i]), 4),
                    "is_peak": bool(is_peak[i]),
                    "peak_drivers": drivers_by_pos.get(i, []),
                }
            )

        return {
            "model_version": self.active_model_version,
            "models": self.model_versions_metadata(),
            "forecasts": forecasts,
        }
