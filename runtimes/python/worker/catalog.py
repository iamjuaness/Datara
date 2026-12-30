"""The algorithms and their settings (stage 31). The app reads the same table from `algorithms.json`."""

from __future__ import annotations

import json
import math
import os
from typing import Any

from common import UserError

with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "algorithms.json"), encoding="utf-8") as _file:
    CATALOG: dict[str, dict[str, Any]] = json.load(_file)

# What the user can select for the preparation of the columns. The first one is not always the default.
PREPARATION = {
    "blanks": ("median", "mean", "neighbors", "iterative", "keep"),
    "scale": ("standard", "robust", "none"),
    "categories": ("one_hot", "ordinal"),
}


def name_of(algorithm: str) -> str:
    """The name for a person. A better version from the search ends with `:tuned`."""
    base, _, tuned = algorithm.partition(":")
    if base == "baseline":
        return "The simple rule"
    return (CATALOG[base]["name"] if base in CATALOG else base) + (", with a search" if tuned else "")


def value_of(setting: dict[str, Any], value: str, where: str):
    """Reads the text of a setting and checks its limits."""
    if setting["kind"] == "choice":
        if value not in setting["options"]:
            raise UserError(f"The setting {where} must be one of: {', '.join(setting['options'])}.")
        return value
    try:
        number = int(value) if setting["kind"] == "integer" else float(value)
    except ValueError:
        number = math.nan
    if not setting["low"] <= number <= setting["high"]:
        whole = "a whole number " if setting["kind"] == "integer" else "a number "
        raise UserError(f"The setting {where} must be {whole}from {setting['low']} to {setting['high']}.")
    return number


def settings_from(parameters: dict[str, Any], task: str) -> dict[str, dict[str, Any]]:
    """The settings that the user wrote for each algorithm, as numbers and texts of Python."""
    found: dict[str, dict[str, Any]] = {}
    for algorithm, values in (parameters.get("settings") or {}).items():
        entry = CATALOG.get(algorithm)
        if entry is None or task not in entry["tasks"]:
            raise UserError(f"The algorithm `{algorithm}` does not fit this task.")
        known = {s["name"]: s for s in entry["settings"] if task in s.get("tasks", entry["tasks"])}
        for name, value in values.items():
            if name not in known:
                raise UserError(f"{entry['name']} has no setting `{name}` for this task.")
            found.setdefault(algorithm, {})[name] = value_of(known[name], str(value), f"{known[name]['label']} of {entry['name']}")
    return found


def written(algorithm: str, settings: dict[str, Any]) -> dict[str, str]:
    """The settings as the texts that `settings_from` reads. A value that the algorithm decides has no text."""
    kinds = {s["name"]: s["kind"] for s in CATALOG[algorithm]["settings"]}
    # `scale` and `None` are the automatic values of a number.
    kept = {name: value for name, value in settings.items() if value is not None and (kinds[name] == "choice" or not isinstance(value, str))}
    return {name: value if kinds[name] == "choice" else str(int(value)) if kinds[name] == "integer" else repr(float(value)) for name, value in kept.items()}


def preparation_from(parameters: dict[str, Any]) -> dict[str, Any]:
    """The preparation that the user selected. A part without a value uses the recommendation."""
    chosen = {name: value for name, value in (parameters.get("preparation") or {}).items() if value is not None}
    for name, options in PREPARATION.items():
        if chosen.get(name, options[0]) not in options:
            raise UserError(f"The preparation `{name}` must be one of: {', '.join(options)}.")
    return chosen
