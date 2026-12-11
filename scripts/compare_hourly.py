"""Validate hourly table versions against the same-hour-last-week forecast."""

import argparse
import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

from prepare_hourly import OUTPUT


def compare(directory):
    manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    # Score all candidates on identical observed hours for which the benchmark exists.
    validation = [("split", "=", "validation")]
    keys = ["bank_id", "channel", "hour_start"]
    benchmark = pd.read_parquet(directory / "v2_history.parquet", filters=validation,
                                columns=keys + ["target_tx_count", "volume_lag_168h"])
    observed = benchmark.dropna(subset=["target_tx_count"])
    paired = observed.dropna(subset=["volume_lag_168h"]).set_index(keys).sort_index()
    if paired.empty:
        raise ValueError("No complete validation hours with weekly references")
    summaries = []

    def score(version, bank, actual, estimate):
        if not np.isfinite(estimate).all():
            raise ValueError(f"Invalid {version} predictions for {bank}")
        total_error = float(np.abs(estimate - actual).sum())
        total_volume = float(actual.sum())
        summaries.append(dict(version=version, bank_id=bank, hours=len(actual),
                              absolute_error_sum=total_error, volume_sum=total_volume))

    params = dict(objective="poisson", learning_rate=0.08, num_leaves=31, seed=42,
                  num_threads=4, deterministic=True, force_col_wise=True, verbosity=-1)
    for bank, rows in paired.groupby(level="bank_id"):
        score("previous_week", bank, rows.target_tx_count.to_numpy(float), rows.volume_lag_168h.to_numpy(float))
    for version, predictors in manifest["model_features"].items():
        data = pd.read_parquet(directory / f"{version}.parquet", filters=[("split", "in", ["train", "validation"])])
        for bank, rows in data.groupby("bank_id"):
            train = rows.loc[rows.split.eq("train") & rows.target_tx_count.notna()]
            bank_keys = paired.xs(bank, level="bank_id", drop_level=False).index
            val = rows.loc[rows.split.eq("validation")].set_index(keys).loc[bank_keys]
            model = lgb.train(params, lgb.Dataset(train[predictors], label=train.target_tx_count.to_numpy(float)),
                              num_boost_round=120)
            score(version, bank, val.target_tx_count.to_numpy(float), model.predict(val[predictors], num_threads=4))
    scores = pd.DataFrame(summaries)
    totals = scores.groupby("version", as_index=False).sum(numeric_only=True).assign(bank_id="ALL")
    scores = pd.concat([scores, totals], ignore_index=True)
    scores["mae"] = scores.absolute_error_sum / scores.hours
    scores["wape_percent"] = (100 * scores.absolute_error_sum / scores.volume_sum.where(scores.volume_sum.ne(0)))
    scores.to_csv(directory / "september_validation.csv", index=False)
    print(f"Compared {len(paired):,} of {len(observed):,} observed September targets with a weekly reference.")
    print(scores.loc[scores.bank_id.eq("ALL"), ["version", "hours", "mae", "wape_percent"]].to_string(index=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--table-dir", type=Path, default=OUTPUT)
    compare(parser.parse_args().table_dir)
