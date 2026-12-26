"""The texts, the numbers and the errors that the parts of the worker share."""

from __future__ import annotations

import math
from typing import Any

ALPHA = 0.05


class UserError(Exception):
    """An error that the user can fix. The app shows the message."""


def positive_of(labels) -> str:
    """The value that a question or a model looks for: a word for yes, or the value with fewer rows."""
    counts = labels.value_counts()
    found = sorted(counts.index)
    yes = ("1", "true", "yes", "y", "si", "sí", "s", "x")
    return next((v for v in found if v.strip().lower() in yes), max(found, key=lambda v: (-counts[v], v)))


def number(value: float | None) -> float | None:
    """Converts NaN and infinity to None, because JSON has no such values."""
    if value is None:
        return None
    value = float(value)
    return value if math.isfinite(value) else None


def metric(name: str, value: float | None) -> dict[str, Any]:
    return {"name": name, "value": number(value)}


def text(value: float | None, digits: int = 4) -> str:
    """Gives a number as a text without a power of 10."""
    value = number(value)
    if value is None:
        return ""
    short = f"{value:.{digits}g}"
    if "e" not in short:
        return short
    if abs(value) >= 1:
        return f"{value:.0f}"
    # The sum with 0 changes -0 to 0.
    return f"{round(value, 6) + 0.0:.6f}".rstrip("0").rstrip(".")


def p_text(p_value: float | None) -> str:
    p_value = number(p_value)
    return "< 0.0001" if p_value is not None and p_value < 0.0001 else text(p_value)


def total_text(value: float) -> str:
    """A total for a sentence, for example `13,957`. A small total keeps its decimals."""
    return f"{value:,.0f}" if abs(value) >= 1000 else text(value, 4)


def percent(value: float) -> str:
    return f"{value * 100:.0f}%"
