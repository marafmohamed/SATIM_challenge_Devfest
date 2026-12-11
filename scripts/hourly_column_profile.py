"""Profile every source column and record its role in the hourly dataset."""

import pandas as pd


# Shared field names receive the same treatment unless a table overrides it.
FIELD_USE = {
    "bank_id": "Identify the bank for grouping, isolation and joins.",
    "bank_name": "Display name. Use bank_id for grouping.",
    "bank_type": "Descriptive. Constant within each bank model.",
    "card_network": "Descriptive. Constant within each bank model.",
    "estimated_active_cards": "Static fleet estimate with no dated history. Reserve for analysis.",
    "gab_count": "ATM fleet snapshot. Reserve until dated fleet sizes are available.",
    "tpe_count": "Terminal fleet snapshot. Reserve until dated fleet sizes are available.",
    "branch_count": "Branch fleet snapshot. Reserve until dated fleet sizes are available.",
    "capacity_tx_per_hour": "Compare whole-bank forecasts with nominal capacity when reporting alerts.",
    "primary_regions": "Bank footprint only. Hourly records lack a transaction region.",
    "user_id": "Resolve event and audit actors for governance.",
    "role": "Use for authorization.",
    "full_name": "Account display only. Exclude from predictors.",
    "email": "Account contact only. Exclude from predictors.",
    "created_at": "Account creation time. Keep in account administration.",
    "timestamp_hour": "Start of the hourly bucket at UTC+01. Anchor lags, target and splits.",
    "channel": "Group hourly counts and encode the payment channel.",
    "tx_type": "Validate expected types and sum them within each bank/channel/hour.",
    "tx_count": "Sum complete observations to form the target. Keep real zeros. A blank means unknown.",
    "approved_count": "Validate approved + declined = total where observed. Same-hour counts reveal the outcome.",
    "declined_count": "Validate the total where observed. A blank means unknown. Exclude from predictors.",
    "amount_dzd": "Check accepted amounts. Same-hour amounts only become available after the hour.",
    "event_id": "Key for calendar audit history and label links.",
    "title": "Display and inspection only. Use structured event categories.",
    "category": "Count active events by calendar category.",
    "start_datetime": "Match overlapping target hours using the start time known at forecast issuance.",
    "end_datetime": "Close the event interval. Assume unchanged fields were recorded at creation.",
    "scope": "Use national calendar events. Bank/channel totals lack precise regional coverage.",
    "channels_concerned": "Split the list and match each named channel exactly.",
    "expected_impact": "Count high-impact calendar events separately. Strength alone does not give direction.",
    "description": "Explanatory text. Exclude from predictors.",
    "source": "Calendar provenance for review.",
    "validation_status": "Reconstruct the status at issuance from CREATE and later audit actions.",
    "confidence_level": "Calendar metadata. Reserve until dated confidence changes can be verified.",
    "responsible_user": "Resolve the calendar owner for governance.",
    "declared_event_id": "Key for declaration audit history and label links.",
    "created_by": "Resolve the creator for governance.",
    "event_type": "Count active declarations by operational category.",
    "declared_impact": "Count high-impact declarations using the value known at issuance.",
    "declared_at": "Earliest time the declaration can be known.",
    "visibility": "Apply publication rules and restrict all declared features to the owning bank.",
    "validated_by": "Check decision provenance. Blank is expected for a pending decision.",
    "validated_at": "Earliest decision availability alongside the audit action. Keep pending decisions blank.",
    "audit_id": "Identify audit actions and order ties deterministically.",
    "entity_type": "Route actions to the calendar or declared-event record.",
    "entity_id": "Join actions to the relevant event.",
    "action": "CREATE establishes availability. Later changes take effect at their own action times.",
    "actor_user_id": "Check the action's author for traceability.",
    "action_timestamp": "Time at which a change becomes knowable.",
    "field_changed": "Identify which event field to replay.",
    "old_value": "Initialize revised fields from their first prior value. Blank on creation is expected.",
    "new_value": "Apply the new value only from the action time onward.",
    "comment": "Audit explanation for reviewers. Exclude from predictors.",
    "label_id": "Identify a historical annotation for later peak evaluation.",
    "label_type": "Evaluate event peaks, drops, incidents and maintenance separately.",
    "linked_event_id": "Optional retrospective event association. Keep unlinked labels.",
}
TABLE_USE = {
    ("users", "bank_id"): "Bank account scope. Blank identifies the central administrator.",
    ("peak_labels_train", "bank_id"): "Evaluation scope. Blank means national and requires an aggregate across active banks.",
    ("peak_labels_train", "channel"): "Select the channel for retrospective evaluation.",
    ("peak_labels_train", "start_datetime"): "Opening boundary for retrospective evaluation only.",
    ("peak_labels_train", "end_datetime"): "Closing boundary for retrospective evaluation only.",
}
NUMERIC = {"estimated_active_cards", "gab_count", "tpe_count", "branch_count", "capacity_tx_per_hour",
           "tx_count", "approved_count", "declined_count", "amount_dzd", "confidence_level"}


def profile_columns(tables):
    rows = []
    for table, frame in tables.items():
        for column, values in frame.items():
            present = values[values.str.strip().ne("")]
            counts = present.value_counts()
            blank = len(frame) - len(present)
            policy = TABLE_USE.get((table, column), FIELD_USE.get(column))
            if column.startswith("launch_"):
                policy = "Defines when this channel becomes available and its age at the target hour."
            if policy is None:
                raise ValueError(f"Assign a column policy for {table}.{column}")
            if column in NUMERIC:
                usable = pd.to_numeric(present, errors="coerce").dropna()
                kind = "number"
            elif column.startswith("launch_") or column.endswith(("_at", "_datetime")) or column in {"action_timestamp", "timestamp_hour"}:
                usable = pd.to_datetime(present, format="ISO8601", utc=True, errors="coerce").dropna().dt.tz_convert("+01:00")
                kind = "timestamp"
            else:
                usable = present
                kind = "text"
            lo = hi = ""
            if kind != "text" and len(usable):
                lo, hi = usable.min(), usable.max()
                if kind == "timestamp":
                    lo, hi = lo.isoformat(), hi.isoformat()
            rows.append(dict(file=table, column=column, kind=kind, rows=len(frame), blank=blank,
                             blank_pct=round(100 * blank / len(frame), 3), distinct=len(counts),
                             invalid_format=len(present)-len(usable), minimum=lo, maximum=hi,
                             most_frequent=counts.index[0] if len(counts) else "",
                             frequency=int(counts.iloc[0]) if len(counts) else 0, treatment=policy))
    return pd.DataFrame(rows)
