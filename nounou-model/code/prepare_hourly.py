"""Validate the SATIM transactions and build a bank-channel-hour panel."""

from pathlib import Path

import pandas as pd


TIMEZONE = "Africa/Algiers"
OPERATION_TYPES = {
    "GAB": {"RETRAIT"},
    "GUICHET": {"RETRAIT"},
    "TPE": {"ACHAT"},
    "ECOMMERCE": {"ACHAT", "AUTRE", "PAIEMENT_FACTURE"},
    "MOBILE": {"ACHAT", "AUTRE", "PAIEMENT_FACTURE", "TRANSFERT"},
}
HOURLY_KEY = ["timestamp_hour", "bank_id", "channel"]
SOURCE_KEY = [*HOURLY_KEY, "tx_type"]
COUNT_COLUMNS = ["tx_count", "approved_count", "declined_count"]


def _read_strings(path: Path, required: list[str]) -> pd.DataFrame:
    frame = pd.read_csv(path, dtype="string", keep_default_na=False)
    if missing := sorted(set(required) - set(frame.columns)):
        raise ValueError(f"{path.name} is missing columns: {', '.join(missing)}")
    return frame


def _parse_hourly_times(values: pd.Series, name: str) -> pd.Series:
    parsed = pd.to_datetime(values, format="%Y-%m-%dT%H:%M:%S%z", errors="coerce", utc=True)
    valid_format = values.str.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:00:00\+01:00")
    invalid = parsed.isna() | ~valid_format.fillna(False)
    if invalid.any():
        raise ValueError(f"{name} has invalid UTC+01:00 hour starts: {values[invalid].head(3).tolist()}")
    return parsed.dt.tz_convert(TIMEZONE)


def _read_launches(path: Path) -> pd.DataFrame:
    launch_columns = [f"launch_{channel}" for channel in OPERATION_TYPES]
    banks = _read_strings(path, ["bank_id", *launch_columns])
    if banks["bank_id"].str.strip().eq("").any() or banks["bank_id"].duplicated().any():
        raise ValueError(f"{path.name} requires a unique, nonempty bank_id for each bank")
    launches = banks.melt(
        id_vars="bank_id",
        value_vars=launch_columns,
        var_name="channel",
        value_name="launched_at",
    )
    launches["channel"] = launches["channel"].str.removeprefix("launch_")
    launches["launched_at"] = _parse_hourly_times(launches["launched_at"], f"{path.name} launch dates")
    return launches


def _parse_counts(frame: pd.DataFrame, source: str) -> None:
    for name in COUNT_COLUMNS:
        text = frame[name].str.strip()
        invalid = ~text.str.fullmatch(r"[0-9]*").fillna(False)
        if invalid.any():
            examples = frame.loc[invalid, [*SOURCE_KEY, name]].head(3).to_dict("records")
            raise ValueError(f"{source} contains invalid nonnegative integers in {name}: {examples}")
        try:
            frame[name] = text.replace("", pd.NA).astype("Int64")
        except (OverflowError, TypeError, ValueError) as exc:
            raise ValueError(f"{source} contains a count outside the integer range in {name}") from exc


def _check_count_components(source_rows: pd.DataFrame) -> int:
    total, approved, declined = (source_rows[name] for name in COUNT_COLUMNS)
    checked = total.notna() & approved.notna() & declined.notna()
    inconsistent = (
        (checked & ((total - approved) != declined))
        | (approved > total).fillna(False)
        | (declined > total).fillna(False)
    )
    if inconsistent.any():
        examples = source_rows.loc[inconsistent, [*SOURCE_KEY, *COUNT_COLUMNS]].head(3)
        raise ValueError(f"Count components disagree with tx_count: {examples.to_dict('records')}")
    return int(checked.sum())


def _active_hour_grid(launches: pd.DataFrame, first: pd.Timestamp, last: pd.Timestamp) -> pd.DataFrame:
    series = [
        pd.DataFrame(
            {
                "timestamp_hour": pd.date_range(max(first, launch.launched_at), last, freq="h"),
                "bank_id": launch.bank_id,
                "channel": launch.channel,
                "expected_types": len(OPERATION_TYPES[launch.channel]),
            }
        )
        for launch in launches.itertuples(index=False)
        if launch.launched_at <= last
    ]
    return pd.concat(series, ignore_index=True)


def build_hourly_panel(data_dir: Path) -> tuple[pd.DataFrame, dict]:
    """Return one row per active hour in the history and its quality checks.

    The source timestamp range sets the history boundaries. Missing or partial
    operation groups stay unknown so each target represents a complete total.
    """
    source = data_dir / "transactions_hourly_train.csv"
    launches = _read_launches(data_dir / "banks.csv")
    raw = _read_strings(source, [*SOURCE_KEY, *COUNT_COLUMNS])
    if raw.empty:
        raise ValueError(f"{source.name} contains no transaction history")

    exact_duplicates = raw.duplicated()
    raw["timestamp_hour"] = _parse_hourly_times(raw["timestamp_hour"], source.name)
    _parse_counts(raw, source.name)
    rows = raw.loc[~exact_duplicates, [*SOURCE_KEY, *COUNT_COLUMNS]].copy()
    conflicts = rows.duplicated(SOURCE_KEY, keep=False)
    if conflicts.any():
        examples = rows.loc[conflicts, SOURCE_KEY].drop_duplicates().head(3).to_dict("records")
        raise ValueError(f"{source.name} contains conflicting records for operation keys: {examples}")

    invalid_type = pd.Series(True, index=rows.index)
    for channel, types in OPERATION_TYPES.items():
        invalid_type &= ~(rows["channel"].eq(channel) & rows["tx_type"].isin(types))
    if invalid_type.any():
        examples = rows.loc[invalid_type, ["channel", "tx_type"]].drop_duplicates().head(3)
        raise ValueError(f"{source.name} contains unexpected channel or tx_type values: {examples.to_dict('records')}")

    rows = rows.merge(launches, on=["bank_id", "channel"], how="left", validate="many_to_one")
    invalid_launch = rows["launched_at"].isna() | rows["timestamp_hour"].lt(rows["launched_at"])
    if invalid_launch.any():
        examples = rows.loc[invalid_launch, HOURLY_KEY].drop_duplicates().head(3)
        raise ValueError(f"{source.name} contains an unknown bank or a pre-launch record: {examples.to_dict('records')}")
    components_checked = _check_count_components(rows)
    raw_total = sum(int(count) for count in raw["tx_count"].dropna())
    if raw_total > 2**63 - 1:
        raise ValueError(f"{source.name} contains a total volume outside the integer range")

    first, last = rows["timestamp_hour"].min(), rows["timestamp_hour"].max()
    grid = _active_hour_grid(launches, first, last).set_index(HOURLY_KEY)
    totals = rows.groupby(HOURLY_KEY, sort=False)["tx_count"].agg(
        present_types="size", observed_types="count", tx_count="sum"
    )
    panel = grid.join(totals)
    panel["is_complete"] = panel["observed_types"].eq(panel["expected_types"]).fillna(False).astype(bool)
    panel["tx_count"] = panel["tx_count"].where(panel["is_complete"])

    observed_total = int(rows["tx_count"].sum())
    duplicate_total = int(raw.loc[exact_duplicates, "tx_count"].sum())
    complete_hours = panel.index[panel["is_complete"]]
    complete_rows = pd.MultiIndex.from_frame(rows[HOURLY_KEY]).isin(complete_hours)
    complete_source_total = int(rows.loc[complete_rows, "tx_count"].sum())
    complete_panel_total = int(panel["tx_count"].sum())
    if raw_total != observed_total + duplicate_total or complete_source_total != complete_panel_total:
        raise ValueError("Hourly totals failed reconciliation with the source transactions")

    quality = {
        "raw_rows": len(raw),
        "exact_duplicate_rows_removed": int(exact_duplicates.sum()),
        "missing_tx_count_rows": int(rows["tx_count"].isna().sum()),
        "count_components_checked_rows": components_checked,
        "panel_rows": len(panel),
        "complete_panel_rows": int(panel["is_complete"].sum()),
        "incomplete_panel_rows": int((~panel["is_complete"]).sum()),
        "complete_zero_panel_rows": int(panel["tx_count"].eq(0).sum()),
        "missing_source_hours": int(panel["present_types"].isna().sum()),
        "partial_source_hours": int(
            (panel["present_types"].notna() & panel["present_types"].ne(panel["expected_types"])).sum()
        ),
        "raw_observed_tx_count_total": raw_total,
        "duplicate_observed_tx_count_total": duplicate_total,
        "deduplicated_observed_tx_count_total": observed_total,
        "incomplete_observed_tx_count_excluded": observed_total - complete_source_total,
        "complete_source_tx_count_total": complete_source_total,
        "complete_panel_tx_count_total": complete_panel_total,
    }
    panel = panel[["tx_count", "is_complete"]].reset_index().sort_values(HOURLY_KEY, ignore_index=True)
    return panel, quality
