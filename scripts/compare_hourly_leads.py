"""Build and validate one LightGBM model per bank for hourly leads 1 through 168."""

import argparse
import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

from prepare_hourly import HOUR, OUTPUT


MAX_LEAD = 168
WINDOWS = (1, 24, MAX_LEAD)
TRAIN_BANDS = ((2, 23), (25, 48), (49, 72), (73, 120), (121, 167))
LABEL = "target_tx_count"
WEEKLY = "target_hour_volume_last_week"
WINDOW_KEY = ["issued_at", "channel"]


def pair_hours(series, time_cols, history_cols):
    """Each pair uses the target calendar and history from the issue hour."""
    series = series.sort_values("hour_start").reset_index(drop=True)
    hours = pd.DatetimeIndex(series.hour_start)
    if len(hours) > 1 and not ((hours[1:] - hours[:-1]) == HOUR).all():
        raise ValueError("Expected one row for each active hour, including missing measurements.")

    # Keep the operational horizons in every sample and rotate through the other leads.
    train_issues = np.flatnonzero(series.split.eq("train"))
    sample_offset = train_issues // 24 + (train_issues % 24) * 17
    sampled_leads = np.column_stack([
        *[np.full(len(train_issues), h) for h in WINDOWS],
        *[low + sample_offset % (high - low + 1) for low, high in TRAIN_BANDS],
    ]).ravel()
    issues = np.repeat(train_issues, len(WINDOWS) + len(TRAIN_BANDS))
    # The source is chronologically split. No training target enters September.
    fits_in_train = issues + sampled_leads - 1 <= train_issues[-1] if len(train_issues) else np.zeros(0, dtype=bool)

    validation_rows = np.flatnonzero(series.split.eq("validation"))
    validation_issues = validation_rows[:max(0, len(validation_rows) - MAX_LEAD + 1)]
    issue_rows = np.concatenate([issues[fits_in_train], np.repeat(validation_issues, MAX_LEAD)])
    leads = np.concatenate([sampled_leads[fits_in_train], np.tile(np.arange(1, MAX_LEAD + 1), len(validation_issues))])
    return build_lead_rows(series, hours, issue_rows, leads, time_cols, history_cols)


def build_lead_rows(series, hours, issue_rows, leads, time_cols, history_cols):
    """Use the target calendar and observations available at each issue time."""
    target_rows = issue_rows + leads - 1

    result = series.iloc[target_rows][["hour_start", "bank_id", "channel", "split", LABEL, *time_cols]]
    result = result.rename(columns={"hour_start": "target_hour_start"}).reset_index(drop=True)
    result.insert(0, "issued_at", hours.take(issue_rows))
    result.insert(1, "lead_hour", leads.astype("int16"))
    for name in history_cols:
        result[f"issue_{name}"] = series[name].to_numpy()[issue_rows]
    # With lead_hour <= 168, this specific target-relative lag always precedes issuance.
    result[WEEKLY] = series["volume_lag_168h"].to_numpy()[target_rows]
    return result


def score_validation(validation, bank):
    """Score paired hours and complete windows on the exact same observations."""
    columns = [LABEL, WEEKLY, "lightgbm"]
    paired = validation.dropna(subset=columns)
    baseline = paired[WEEKLY]
    truth = paired[LABEL]
    hourly = paired.assign(weekly_error=(truth - baseline).abs(),
                           model_error=(truth - paired.lightgbm).abs())

    def errors(rows, group):
        return rows.groupby(group, as_index=False).agg(
            examples=(LABEL, "size"), actual_volume=(LABEL, "sum"),
            weekly_abs_error=("weekly_error", "sum"), model_abs_error=("model_error", "sum"))

    lead_scores = errors(hourly, "lead_hour").assign(bank_id=bank)
    lead_scores["eligible_examples"] = validation.groupby("lead_hour").size().reindex(
        lead_scores.lead_hour).to_numpy()
    windows = []
    for width in WINDOWS:
        segment = paired.loc[paired.lead_hour.le(width)]
        groups = segment.groupby(WINDOW_KEY, as_index=False)
        totals = groups[columns].sum()
        complete = totals.loc[groups.size()["size"].eq(width)].copy()
        complete["weekly_error"] = (complete[LABEL] - complete[WEEKLY]).abs()
        complete["model_error"] = (complete[LABEL] - complete.lightgbm).abs()
        complete["window_hours"] = width
        report = errors(complete, "window_hours").assign(
            bank_id=bank, eligible_examples=validation[WINDOW_KEY].drop_duplicates().shape[0])
        windows.append(report)
    return lead_scores, pd.concat(windows, ignore_index=True)


def report_scores(parts, key):
    by_bank = pd.concat(parts, ignore_index=True)
    totals = by_bank.drop(columns="bank_id").groupby(key, as_index=False).sum().assign(bank_id="ALL")
    report = pd.concat([by_bank, totals], ignore_index=True)
    for name in ("weekly", "model"):
        report[f"{name}_mae"] = report[f"{name}_abs_error"] / report.examples
        report[f"{name}_wape_percent"] = 100 * report[f"{name}_abs_error"] / report.actual_volume.where(
            report.actual_volume.ne(0))
    return report


def compare(directory):
    output = directory / "dynamic-leads"
    output.mkdir(parents=True, exist_ok=True)
    original = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    time_cols = original["model_features"]["v1_time"]
    history_cols = [c for c in original["model_features"]["v2_history"] if c not in time_cols]
    features = ["lead_hour", *time_cols, *[f"issue_{c}" for c in history_cols], WEEKLY]
    source = pd.read_parquet(directory / "v2_history.parquet",
                             filters=[("split", "in", ["train", "validation"])])
    params = dict(objective="poisson", learning_rate=0.08, num_leaves=31, seed=42,
                  num_threads=4, deterministic=True, force_col_wise=True, verbosity=-1)
    leads, windows, row_counts = [], [], {}
    for bank, rows in source.groupby("bank_id"):
        table = pd.concat([pair_hours(series, time_cols, history_cols)
                           for _, series in rows.groupby("channel")], ignore_index=True)
        train = table.loc[table.split.eq("train") & table[LABEL].notna()]
        validation = table.loc[table.split.eq("validation")].copy()
        expected_leads = set(range(1, MAX_LEAD + 1))
        if set(train.lead_hour) != expected_leads or set(validation.lead_hour) != expected_leads:
            raise ValueError(f"{bank} needs training and validation observations across all leads.")
        model = lgb.train(params, lgb.Dataset(train[features], label=train[LABEL].to_numpy(float)),
                          num_boost_round=120)
        validation["lightgbm"] = model.predict(validation[features], num_threads=4)
        if not np.isfinite(validation.lightgbm).all():
            raise ValueError(f"Nonfinite predictions for {bank}.")
        bank_leads, bank_windows = score_validation(validation, bank)
        leads.append(bank_leads)
        windows.append(bank_windows)
        table.to_parquet(output / f"{bank}.parquet", index=False, compression="zstd")
        model.save_model(str(output / f"{bank}.lgb.txt"))
        row_counts[bank] = {"training_with_target": len(train), "validation": len(validation)}
        print(f"{bank} · {len(train):,} training examples · {len(validation):,} validation examples", flush=True)
    lead_report = report_scores(leads, "lead_hour")
    window_report = report_scores(windows, "window_hours")
    lead_report.to_csv(output / "september_by_lead.csv", index=False)
    window_report.to_csv(output / "september_by_window.csv", index=False)
    manifest = {
        "max_lead_hour": MAX_LEAD,
        "target_hour_rule": "target_hour_start = issued_at + (lead_hour - 1) hours",
        "target": LABEL,
        "predictors": features,
        "training_leads_at_each_issue": {"fixed": WINDOWS, "one_rotating_lead_per_band": TRAIN_BANDS},
        "validation": "Every September issue time with a full 168-hour forecast window inside September.",
        "baseline": WEEKLY,
        "min_model_inputs": "Use only the predictors listed here. Select the bank model by bank_id.",
        "rows_by_bank": row_counts,
    }
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    cols = ["examples", "weekly_mae", "model_mae", "weekly_wape_percent", "model_wape_percent"]
    selected = lead_report.loc[lead_report.bank_id.eq("ALL") & lead_report.lead_hour.isin(WINDOWS)]
    print("\nIndividual target hours\n" + selected[["lead_hour", *cols]].round(2).to_string(index=False))
    print("\nForecast window totals\n" + window_report.loc[window_report.bank_id.eq("ALL"),
          ["window_hours", *cols]].round(2).to_string(index=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--table-dir", type=Path, default=OUTPUT)
    compare(parser.parse_args().table_dir)
