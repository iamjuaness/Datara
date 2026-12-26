"""The statistics that answer a question (stage 18).

Each answer has the method and its reason, the assumptions, the size of the effect and the limits, so
another person can check it.
"""

from __future__ import annotations

import math
from typing import Any

from common import ALPHA, UserError, metric, number, p_text, percent, positive_of, text, total_text

MAX_GROUPS = 50
MAX_CATEGORIES = 50
MAX_FEATURES = 10
# A category becomes one column for each of its values. More values need more rows and tell less.
MAX_LEVELS = 12
MAX_PAIRS = 45
MIN_NORMALITY_ROWS = 8
SHAPIRO_MAX_ROWS = 5000
# The points of a chart.
MAX_CURVE_POINTS = 300
SIMULATIONS = 5000
# The number of earlier dates that check a simulation.
CHECKS = 8
BINS = 30
# The z values of a 95% interval and of a chance of 80% to find an effect.
Z_ALPHA, Z_POWER = 1.959964, 0.841621
NOT_A_CAUSE = "The data are not from an experiment. A relation is not a cause."
BLANK_ROWS = "The rows with a blank in a selected column are not in the result"


def answer(
    *,
    method: str,
    reason: str,
    conclusion: str,
    metrics: list[dict[str, Any]],
    table: dict[str, Any] | None = None,
    hypothesis: str | None = None,
    assumptions: list[dict[str, Any]] | None = None,
    effect: dict[str, Any] | None = None,
    limits: list[str] | None = None,
    details: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "metrics": metrics,
        "table": table,
        "conclusion": conclusion,
        "study": {
            "method": method,
            "reason": reason,
            "hypothesis": hypothesis,
            "assumptions": assumptions or [],
            "effect": effect,
            "limits": limits or [],
            "details": details,
        },
    }


def assumption(name: str, ok: bool | None, detail: str) -> dict[str, Any]:
    """`ok` is `None` if the data cannot show it."""
    return {"name": name, "ok": None if ok is None else bool(ok), "detail": detail}


def effect_of(name: str, value: float | None, size: str, low: float | None = None, high: float | None = None):
    return {"name": name, "value": number(value), "low": number(low), "high": number(high), "size": size}


def size_name(value: float | None, small: float, medium: float, large: float) -> str:
    """The usual words of Cohen for the size of an effect."""
    value = abs(number(value) or 0.0)
    if value < small:
        return "very small"
    return "small" if value < medium else "medium" if value < large else "large"


def verdict(p_value: float | None, yes: str, no: str, size: str | None = None) -> str:
    p_value = number(p_value)
    if p_value is None:
        return "The test cannot give a p-value for these data."
    if p_value < ALPHA:
        # Many rows make each small difference significant.
        found = f" The effect is {size}." if size else ""
        return f"{yes[0].upper()}{yes[1:]}{found} The p-value ({p_text(p_value)}) is less than {ALPHA}."
    return f"{no[0].upper()}{no[1:]} The p-value ({p_text(p_value)}) is not less than {ALPHA}."


def read_frame(path: str, columns: list[str]):
    import pyarrow.parquet as pq

    names = list(dict.fromkeys(columns))
    return pq.read_table(path, columns=names).to_pandas(date_as_object=False)


def as_numbers(frame, column: str):
    """The numbers of a column. An infinite number is a blank."""
    import numpy as np
    from pandas.api import types

    if not types.is_numeric_dtype(frame[column]) or types.is_bool_dtype(frame[column]):
        raise UserError(f"The column `{column}` is not a number column.")
    return frame[column].astype(float).replace([np.inf, -np.inf], np.nan)


def as_labels(values):
    """The categories as texts. A blank stays blank. Datara shows `true` and `false`."""
    from pandas.api import types

    def label(value):
        if isinstance(value, bool):
            return "true" if value else "false"
        if isinstance(value, float) and value.is_integer():
            return str(int(value))
        return str(value)

    if types.is_datetime64_any_dtype(values):
        return values.dt.strftime("%Y-%m-%d").astype(object)
    return values.astype(object).map(label, na_action="ignore")


def blank_limit(before: int, after: int) -> list[str]:
    return [f"{BLANK_ROWS}: {before - after} of {before}."] if after < before else []


def shape(values) -> tuple[bool | None, str]:
    """Tells if a mean is a good summary of the values, and why."""
    from scipy import stats

    n = len(values)
    if n < MIN_NORMALITY_ROWS:
        return None, f"{n} values are too few to check the distribution."
    skew = number(stats.skew(values)) or 0.0
    # The rule of Cochran: the mean of many rows is almost normal if n is more than 25 times the squared skewness.
    needed = max(30, math.ceil(25 * skew * skew))
    if n >= needed:
        return True, f"{n} values are sufficient for their skewness ({text(skew, 2)})."
    if n < 30:
        p_value = number(stats.shapiro(values).pvalue)
        if p_value is None or p_value >= ALPHA:
            return True, f"{n} values, and they can be from a normal distribution (Shapiro-Wilk p-value: {p_text(p_value)})."
        return False, f"{n} values that are not from a normal distribution (Shapiro-Wilk p-value: {p_text(p_value)})."
    return False, f"The values are very asymmetric (skewness: {text(skew, 2)}). Their mean needs {needed} or more values, and there are {n}."


def choose(method: str, checks: list[tuple[str, bool | None, str]], means: str, ranks: str) -> tuple[bool, str]:
    """Selects the comparison of means or of ranks. Returns `True` for the means, and the reason."""
    if method == "means":
        return True, "You selected the comparison of the means."
    if method == "ranks":
        return False, "You selected the comparison of the ranks."
    if method != "auto":
        raise UserError(f"The method `{method}` is not known.")
    bad = [name for name, ok, _ in checks if ok is False]
    if bad:
        return False, f"{ranks} uses the order of the values and not their mean, because the mean is not a good summary of {', '.join(bad[:3])}."
    return True, f"{means} compares the means, because they are a good summary of these values."


def summary_table(groups: dict[str, Any]) -> dict[str, Any]:
    import numpy as np

    rows = []
    for name, values in groups.items():
        low, first, median, third, high = np.percentile(values, [0, 25, 50, 75, 100])
        std = values.std(ddof=1) if len(values) > 1 else None
        rows.append([name, str(len(values)), *(text(v, 6) for v in (values.mean(), std, low, first, median, third, high))])
    return {
        "columns": ["Group", "Rows", "Mean", "Standard deviation", "Minimum", "Quartile 1", "Median", "Quartile 3", "Maximum"],
        "rows": rows,
    }


def split(frame, column: str, group: str) -> tuple[dict[str, Any], list[str]]:
    import pandas as pd

    values = pd.DataFrame({"value": as_numbers(frame, column), "group": as_labels(frame[group])}).dropna()
    found = {str(name): part["value"].to_numpy() for name, part in values.groupby("group", sort=False)}
    if len(found) > MAX_GROUPS:
        raise UserError(f"The column `{group}` has more than {MAX_GROUPS} groups.")
    if len(found) < 2:
        raise UserError(f"The column `{group}` has {len(found)} groups with values. A comparison needs 2 or more groups.")
    if any(len(part) < 2 for part in found.values()):
        raise UserError("Each group needs 2 or more values.")
    return found, blank_limit(len(frame), len(values))


def two_means(a, b) -> dict[str, float | None]:
    """The Welch t-test with its interval, the standard size of the difference and what the test could find."""
    from scipy import stats

    result = stats.ttest_ind(a, b, equal_var=False)
    low, high = result.confidence_interval(0.95)
    spread = math.sqrt(((len(a) - 1) * a.var(ddof=1) + (len(b) - 1) * b.var(ddof=1)) / (len(a) + len(b) - 2))
    # The correction of Hedges for few rows.
    correction = 1 - 3 / (4 * (len(a) + len(b)) - 9)
    difference = a.mean() - b.mean()
    return {
        "t": result.statistic,
        "p": result.pvalue,
        "df": result.df,
        "difference": difference,
        "low": low,
        "high": high,
        "g": difference / spread * correction if spread > 0 else None,
        "detectable": (Z_ALPHA + Z_POWER) * math.sqrt(a.var(ddof=1) / len(a) + b.var(ddof=1) / len(b)),
    }


def compare(frame, column: str, group: str, method: str = "auto"):
    """Compares a number in two or more groups."""
    import numpy as np
    from scipy import stats

    groups, limits = split(frame, column, group)
    names, samples = list(groups), list(groups.values())
    if all(np.ptp(values) == 0 for values in samples):
        raise UserError(f"The values of `{column}` do not change in the groups, so a test is not possible.")
    pair = len(names) == 2
    checks = [(name, *shape(values)) for name, values in groups.items()]
    means, reason = choose(
        method,
        checks,
        "The Welch t-test" if pair else "The Welch ANOVA",
        "The Mann-Whitney test" if pair else "The Kruskal-Wallis test",
    )
    limits += [NOT_A_CAUSE]
    assumptions = [assumption("Independent rows", None, "Each row must be a different person, order or object. The data cannot show this.")]
    if means:
        weak = [name for name, ok, _ in checks if ok is not True]
        detail = " ".join(f"{name}: {why}" for name, ok, why in checks if ok is not True) or "Each group has sufficient values for its distribution."
        assumptions.append(assumption("The mean is a good summary", None if weak and all(ok is not False for _, ok, _ in checks) else not weak, detail))
        assumptions.append(assumption("Equal variances", None, "This method does not need equal variances."))
    else:
        assumptions.append(assumption("The order of the values", True, "The test reads only the order, so extreme values do not change it."))
    table = summary_table(groups)

    if pair:
        a, b = samples
        if means:
            found = two_means(a, b)
            size = size_name(found["g"], 0.2, 0.5, 0.8)
            if number(found["p"]) is not None and found["p"] >= ALPHA:
                limits.append(f"With these rows, the test finds a difference of {text(found['detectable'])} or more in 80% of the cases. A smaller difference can exist.")
            return answer(
                method="Welch t-test",
                reason=reason,
                hypothesis=f"The mean of `{column}` is equal in {names[0]} and in {names[1]}.",
                assumptions=assumptions,
                effect=effect_of(
                    f"Mean of {names[0]} minus mean of {names[1]}", found["difference"], f"{size} (Hedges' g: {text(found['g'], 2)})", found["low"], found["high"]
                ),
                limits=limits,
                metrics=[metric("t", found["t"]), metric("p-value", found["p"]), metric("Degrees of freedom", found["df"])],
                table=table,
                conclusion=verdict(
                    found["p"],
                    f"the mean of {names[0] if found['difference'] > 0 else names[1]} is greater than the mean of {names[1] if found['difference'] > 0 else names[0]}.",
                    f"the data do not show a difference between the means of {names[0]} and {names[1]}.",
                    size,
                ),
            )
        result = stats.mannwhitneyu(a, b, alternative="two-sided")
        # The chance that a value of the first group is greater. An equal value counts as one half.
        chance = result.statistic / (len(a) * len(b))
        size = size_name(2 * chance - 1, 0.1, 0.3, 0.5)
        return answer(
            method="Mann-Whitney U test",
            reason=reason,
            hypothesis=f"A value of {names[0]} is not usually greater or less than a value of {names[1]}.",
            assumptions=assumptions,
            effect=effect_of(f"Chance that a value of {names[0]} is greater than a value of {names[1]}", chance, f"{size} (50% is no difference)"),
            limits=[*limits, "The result is about the order of the values, not about their total or their mean."],
            metrics=[metric("U", result.statistic), metric("p-value", result.pvalue)],
            table=table,
            conclusion=verdict(
                result.pvalue,
                f"the values of {names[0] if chance > 0.5 else names[1]} are usually greater.",
                f"the data do not show a difference between {names[0]} and {names[1]}.",
                size,
            ),
        )

    rows = sum(len(values) for values in samples)
    if means:
        from statsmodels.stats.oneway import anova_oneway

        if any(np.ptp(values) == 0 for values in samples):
            raise UserError("One group has only one different value, so the Welch ANOVA is not possible. Select the comparison of the ranks.")
        result = anova_oneway(samples, use_var="unequal")
        between = sum(len(v) * (v.mean() - np.concatenate(samples).mean()) ** 2 for v in samples)
        total = ((np.concatenate(samples) - np.concatenate(samples).mean()) ** 2).sum()
        within = (total - between) / (rows - len(samples))
        share = max(0.0, (between - (len(samples) - 1) * within) / (total + within))
        statistic, p_value, name = result.statistic, result.pvalue, "omega squared"
        numbers = [metric("F", statistic), metric("p-value", p_value), metric("Degrees of freedom between groups", result.df[0]), metric("Degrees of freedom within groups", result.df[1])]
        pairs = pairs_of_means(names, samples)
    else:
        result = stats.kruskal(*samples)
        share = max(0.0, (result.statistic - len(samples) + 1) / (rows - len(samples)))
        statistic, p_value, name = result.statistic, result.pvalue, "epsilon squared"
        numbers = [metric("H", statistic), metric("p-value", p_value), metric("Degrees of freedom", len(samples) - 1)]
        pairs = pairs_of_ranks(names, samples)
    size = size_name(share, 0.01, 0.06, 0.14)
    middles = [np.mean(sample) if means else np.median(sample) for sample in samples]
    high, low = int(np.argmax(middles)), int(np.argmin(middles))
    leader = f" {names[high]} has the highest {'mean' if means else 'median'} ({text(middles[high])}), and {names[low]} has the lowest ({text(middles[low])})." if middles[high] > middles[low] else ""
    if len(names) * (len(names) - 1) // 2 > MAX_PAIRS:
        limits.append(f"The table of the pairs shows the {MAX_PAIRS} pairs with the smallest p-values.")
    return answer(
        method="Welch ANOVA" if means else "Kruskal-Wallis test",
        reason=reason,
        hypothesis=f"`{column}` is equal in all the groups of `{group}`.",
        assumptions=assumptions,
        effect=effect_of(f"Part of the variation of {column} that {group} explains", share, f"{size} ({name})"),
        limits=limits,
        metrics=numbers,
        table=table,
        details=pairs,
        conclusion=verdict(
            p_value,
            f"one or more groups are different.{leader}",
            "the data do not show a difference between the groups.",
            size,
        ),
    )


def pair_table(columns: list[str], rows: list[tuple[float, list[str]]]) -> dict[str, Any]:
    rows.sort(key=lambda row: row[0])
    return {
        "columns": [*columns, "p-value", "Different"],
        "rows": [[*cells, p_text(p), "Yes" if p < ALPHA else "No"] for p, cells in rows[:MAX_PAIRS]],
    }


def pairs_of_means(names: list[str], samples: list[Any]) -> dict[str, Any]:
    """The Games-Howell test. It corrects the p-values for the number of pairs."""
    from scipy import stats

    result = stats.tukey_hsd(*samples, equal_var=False)
    interval = result.confidence_interval(0.95)
    rows = []
    for i, a in enumerate(names):
        for j in range(i + 1, len(names)):
            cells = [a, names[j], text(result.statistic[i, j]), text(interval.low[i, j]), text(interval.high[i, j])]
            rows.append((float(result.pvalue[i, j]), cells))
    return pair_table(["Group A", "Group B", "Mean of A minus B", "Lower 95%", "Upper 95%"], rows)


def pairs_of_ranks(names: list[str], samples: list[Any]) -> dict[str, Any]:
    """One Mann-Whitney test for each pair, with the correction of Holm."""
    from scipy import stats

    found = []
    for i, a in enumerate(names):
        for j in range(i + 1, len(names)):
            result = stats.mannwhitneyu(samples[i], samples[j], alternative="two-sided")
            found.append((float(result.pvalue), [a, names[j], percent(result.statistic / (len(samples[i]) * len(samples[j])))]))
    found.sort(key=lambda row: row[0])
    return pair_table(["Group A", "Group B", "Chance that A is greater"], [(p, cells) for p, (_, cells) in zip(holm([p for p, _ in found]), found)])


def holm(p_values: list[float]) -> list[float]:
    """The correction of Holm for sorted p-values."""
    corrected, highest = [], 0.0
    for i, p in enumerate(p_values):
        highest = max(highest, min(1.0, p * (len(p_values) - i)))
        corrected.append(highest)
    return corrected


def paired(frame, before: str, after: str, method: str = "auto"):
    """Compares two numbers of the same row."""
    import numpy as np
    import pandas as pd
    from scipy import stats

    values = pd.DataFrame({"before": as_numbers(frame, before), "after": as_numbers(frame, after)}).dropna()
    change = (values["after"] - values["before"]).to_numpy()
    n = len(change)
    if n < 2:
        raise UserError("The comparison needs 2 or more rows with the two values.")
    if np.ptp(change) == 0:
        raise UserError("The change is equal in all the rows, so a test is not possible.")
    ok, detail = shape(change)
    means, reason = choose(method, [("the changes", ok, detail)], "The paired t-test", "The Wilcoxon signed-rank test")
    limits = blank_limit(len(frame), n) + ["Without a group that did not change, another cause can explain the change."]
    table = summary_table({before: values["before"].to_numpy(), after: values["after"].to_numpy(), "Change": change})
    interval = stats.t.interval(0.95, n - 1, loc=change.mean(), scale=stats.sem(change))
    size = size_name(change.mean() / change.std(ddof=1), 0.2, 0.5, 0.8)
    if means:
        result = stats.ttest_rel(values["after"], values["before"])
        name, numbers = "Paired t-test", [metric("t", result.statistic), metric("p-value", result.pvalue), metric("Rows", n)]
        checks = [assumption("The mean is a good summary of the change", ok, detail)]
        direction = change.mean()
        effect = effect_of(f"Mean of {after} minus {before}", change.mean(), f"{size} (Cohen's d: {text(change.mean() / change.std(ddof=1), 2)})", *interval)
    else:
        result = stats.wilcoxon(change)
        name, numbers = "Wilcoxon signed-rank test", [metric("W", result.statistic), metric("p-value", result.pvalue), metric("Rows", n)]
        checks = [assumption("The order of the changes", True, "The test reads the order of the changes, so extreme values do not change it.")]
        ranks = stats.rankdata(np.abs(change[change != 0])) * np.sign(change[change != 0])
        direction = ranks.sum()
        balance = ranks.sum() / np.abs(ranks).sum()
        size = size_name(balance, 0.1, 0.3, 0.5)
        effect = effect_of(f"Median of {after} minus {before}", float(np.median(change)), f"{size} (rank-biserial correlation: {text(balance, 2)})")
    return answer(
        method=name,
        reason=reason,
        hypothesis=f"`{before}` and `{after}` are equal, apart from random changes.",
        assumptions=[assumption("The two values are of the same row", None, "Each row must be one person or object, with its two values. The data cannot show this."), *checks],
        effect=effect,
        limits=limits,
        metrics=numbers,
        table=table,
        conclusion=verdict(
            result.pvalue,
            f"`{after}` is {'greater' if direction > 0 else 'less'} than `{before}`.",
            f"the data do not show a change from `{before}` to `{after}`.",
            size,
        ),
    )


def correlation(frame, left: str, right: str, method: str = "auto"):
    """The relation between two numbers."""
    import numpy as np
    import pandas as pd
    from scipy import stats

    values = pd.DataFrame({"left": as_numbers(frame, left), "right": as_numbers(frame, right)}).dropna()
    x, y, n = values["left"].to_numpy(), values["right"].to_numpy(), len(values)
    if n < 5:
        raise UserError("The correlation needs 5 or more rows with the two values.")
    for name, column in ((left, x), (right, y)):
        if np.ptp(column) == 0:
            raise UserError(f"All the values of `{name}` are equal.")
    pearson, spearman = stats.pearsonr(x, y), stats.spearmanr(x, y)
    skews = {left: number(stats.skew(x)) or 0.0, right: number(stats.skew(y)) or 0.0}
    asymmetric = [name for name, skew in skews.items() if abs(skew) > 2]
    curved = abs(spearman.statistic) - abs(pearson.statistic) > 0.1
    if method == "auto":
        if asymmetric:
            method, reason = "spearman", f"Spearman uses the order of the values, because `{asymmetric[0]}` has extreme values (skewness: {text(skews[asymmetric[0]], 2)})."
        elif curved:
            method, reason = "spearman", "Spearman uses the order of the values, because the relation is not a straight line."
        else:
            method, reason = "pearson", "Pearson measures a relation in a straight line, and the data have no extreme values."
    else:
        reason = f"You selected {method.capitalize()}."
    if method == "pearson":
        value, p_value = pearson.statistic, pearson.pvalue
        error = 1 / math.sqrt(n - 3)
    elif method == "spearman":
        value, p_value = spearman.statistic, spearman.pvalue
        error = math.sqrt((1 + value**2 / 2) / (n - 3))
    elif method == "kendall":
        kendall = stats.kendalltau(x, y)
        value, p_value = kendall.statistic, kendall.pvalue
        error = math.sqrt(0.437 / (n - 4))
    else:
        raise UserError(f"The method `{method}` is not known.")
    # The interval of Fisher. It has no meaning for a perfect relation.
    low, high = (None, None)
    if abs(value) < 1:
        low, high = (math.tanh(math.atanh(value) + side * Z_ALPHA * error) for side in (-1, 1))
    size = size_name(value, 0.1, 0.3, 0.5)
    fit = stats.linregress(x, y)
    # The chart shows some points of the data.
    sample = values.sample(min(n, MAX_CURVE_POINTS), random_state=0)
    return answer(
        method=f"{method.capitalize()} correlation",
        reason=reason,
        hypothesis=f"`{left}` and `{right}` are not related.",
        assumptions=[
            assumption("Independent rows", None, "Each row must be a different person, order or object. The data cannot show this."),
            assumption("No extreme values", not asymmetric, f"Skewness of `{left}`: {text(skews[left], 2)}. Skewness of `{right}`: {text(skews[right], 2)}."),
            assumption("A straight line", not curved, f"Pearson: {text(pearson.statistic, 2)}. Spearman: {text(spearman.statistic, 2)}. A large difference tells that the relation is a curve."),
        ],
        effect=effect_of(f"{method.capitalize()} correlation, from -1 to 1", value, size, low, high),
        limits=[*blank_limit(len(frame), n), NOT_A_CAUSE],
        metrics=[
            metric("Correlation", value),
            metric("p-value", p_value),
            metric("Rows", n),
            metric(f"Change of {right} for 1 more of {left}", fit.slope),
        ],
        table={"columns": [left, right], "rows": [[text(a, 8), text(b, 8)] for a, b in sample.itertuples(index=False)]},
        conclusion=verdict(
            p_value,
            f"when `{left}` goes up, `{right}` usually goes {'up' if value > 0 else 'down'}.",
            f"the data do not show a relation between `{left}` and `{right}`.",
            size,
        ),
    )


def chi_square(frame, left: str, right: str):
    """The relation between two categories."""
    import pandas as pd
    from scipy import stats

    values = pd.DataFrame({"left": as_labels(frame[left]), "right": as_labels(frame[right])}).dropna()
    counts = pd.crosstab(values["left"], values["right"])
    for name, size in ((left, counts.shape[0]), (right, counts.shape[1])):
        if size > MAX_CATEGORIES:
            raise UserError(f"The column `{name}` has more than {MAX_CATEGORIES} categories.")
        if size < 2:
            raise UserError(f"The column `{name}` needs 2 or more categories.")
    # The correction of Yates makes the test too careful, and Fisher covers the small tables.
    result = stats.chi2_contingency(counts, correction=False)
    expected = result.expected_freq
    small = float((expected < 5).mean())
    enough = small <= 0.2 and expected.min() >= 1
    exact = counts.shape == (2, 2) and not enough
    p_value = stats.fisher_exact(counts).pvalue if exact else result.pvalue
    total = int(counts.to_numpy().sum())
    cramers_v = math.sqrt(result.statistic / (total * (min(counts.shape) - 1)))
    size = size_name(cramers_v, 0.1, 0.3, 0.5)
    # The cells that are far from the counts of two categories without a relation.
    residuals = (counts - expected) / (expected * (1 - counts.sum(axis=1).to_numpy()[:, None] / total) * (1 - counts.sum(axis=0).to_numpy()[None, :] / total)) ** 0.5
    cells = residuals.stack().sort_values(key=abs, ascending=False)
    rows = [
        [str(a), str(b), str(int(counts.loc[a, b])), text(expected[counts.index.get_loc(a), counts.columns.get_loc(b)]), text(value, 2), "More than expected" if value > 0 else "Less than expected"]
        for (a, b), value in cells.items()
        if abs(value) > 2
    ][:15]
    metrics = [metric("Chi-square", result.statistic), metric("p-value", p_value), metric("Degrees of freedom", result.dof), metric("Cramér's V", cramers_v), metric("Rows", total)]
    limits = [*blank_limit(len(frame), total), NOT_A_CAUSE]
    if not enough and not exact:
        limits.append("Some combinations have few rows, so the p-value is an approximation. Group the small categories and try again.")
    return answer(
        method="Fisher exact test" if exact else "Chi-square test",
        reason="Some combinations have few rows, and Fisher is exact for a table of 2 × 2." if exact else "The test compares the counts with the counts of two categories without a relation.",
        hypothesis=f"`{left}` and `{right}` are not related.",
        assumptions=[
            assumption("Independent rows", None, "Each row must be a different person, order or object. The data cannot show this."),
            assumption("Sufficient rows in each combination", enough, f"{percent(small)} of the combinations have an expected count of less than 5. The maximum is 20%."),
        ],
        effect=effect_of("Cramér's V, from 0 to 1", cramers_v, size),
        limits=limits,
        metrics=metrics,
        table={"columns": [f"{left} \\ {right}", *map(str, counts.columns)], "rows": [[str(name), *map(str, row)] for name, row in zip(counts.index, counts.to_numpy())]},
        details={"columns": [left, right, "Rows", "Expected rows", "Difference (z)", "Meaning"], "rows": rows} if rows else None,
        conclusion=verdict(p_value, f"`{left}` and `{right}` are related.", f"the data do not show a relation between `{left}` and `{right}`.", size),
    )


def components(frame, columns: list[str]):
    """The principal components: the columns that change together, and a map of the rows in two directions."""
    import numpy as np

    if len(columns) < 2:
        raise UserError("Select 2 or more number columns.")
    rows = frame[columns].copy()
    for name in columns:
        rows[name] = as_numbers(frame, name)
    rows = rows.dropna()
    n, k = rows.shape
    if n <= k or n < 10:
        raise UserError(f"The question needs {max(10, k + 1)} or more rows without blanks.")
    spread = rows.std(ddof=0)
    if (spread == 0).any():
        raise UserError(f"All the values of `{spread.idxmin()}` are equal. Remove it from the question.")
    # Without equal scales, the column with the largest numbers is the first component.
    scaled = ((rows - rows.mean()) / spread).to_numpy()
    _, sizes, directions = np.linalg.svd(scaled, full_matrices=False)
    # The sign of a component has no meaning. The column with the most weight is positive.
    directions *= np.sign(directions[np.arange(k), np.abs(directions).argmax(axis=1)])[:, None]
    shares = sizes**2 / (sizes**2).sum()
    needed = int(np.searchsorted(shares.cumsum(), 0.8 - 1e-9)) + 1
    weights = directions.T * sizes / math.sqrt(n)
    strongest = float(np.abs(np.corrcoef(scaled, rowvar=False) - np.eye(k)).max())

    def members(sign: int) -> str:
        found = [i for i in np.argsort(-np.abs(weights[:, 0])) if weights[i, 0] * sign >= 0.5]
        return ", ".join(f"`{columns[i]}`" for i in found[:5])

    together, against = members(1), members(-1)
    related = strongest >= 0.3
    # Without relations, the weights are only chance.
    first = "" if not related else f" Component 1 joins {together}{f'. It goes down when {against} goes up' if against else ''}." if together else ""
    places = scaled @ directions.T[:, :2]
    sample = np.random.default_rng(0).permutation(n)[:MAX_CURVE_POINTS]
    shown = min(k, 5)
    return answer(
        method="Principal component analysis (PCA)",
        reason="It changes many columns into some components. Each component joins the columns that change together. All the columns have the same scale.",
        assumptions=[
            assumption("The columns are related", related, f"The strongest correlation between two columns is {text(strongest, 2)}. Without relations, the components do not help."),
            assumption("A straight line", None, "The components read only straight relations."),
        ],
        limits=[*blank_limit(len(frame), n), f"The map shows {percent(shares[:2].sum())} of the variation. Two points that are near on the map can be different in the other components.", NOT_A_CAUSE],
        metrics=[*[metric(f"Component {i + 1}", shares[i]) for i in range(shown)], metric("Components for 80% of the variation", needed), metric("Rows", n)],
        table={"columns": ["Component 1", "Component 2"], "rows": [[text(a, 4), text(b, 4)] for a, b in places[sample]]},
        details={"columns": ["Column", *[f"Component {i + 1}" for i in range(shown)]], "rows": [[name, *[text(w, 2) for w in weights[i, :shown]]] for i, name in enumerate(columns)]},
        conclusion=("" if related else "The columns do not change together, so the components do not make the table simpler. ")
        + f"{needed} of {k} components have {percent(shares[:needed].sum())} of the variation.{first}",
    )


def normality(frame, column: str):
    import numpy as np
    from scipy import stats

    values = as_numbers(frame, column).dropna().to_numpy()
    if len(values) < MIN_NORMALITY_ROWS:
        raise UserError("The normality test needs 8 or more values.")
    if np.ptp(values) == 0:
        raise UserError(f"All the values of `{column}` are equal.")
    small = len(values) <= SHAPIRO_MAX_ROWS
    result = stats.shapiro(values) if small else stats.normaltest(values)
    skew, kurtosis = stats.skew(values), stats.kurtosis(values)
    size = size_name(skew, 0.5, 1, 2)
    return answer(
        method="Shapiro-Wilk test" if small else "D'Agostino K² test",
        reason="It is the usual test for 5,000 values or less." if small else "It is for more than 5,000 values.",
        hypothesis=f"The values of `{column}` are from a normal distribution.",
        effect=effect_of("Skewness (0 is symmetric)", skew, f"{size} asymmetry"),
        limits=[
            *blank_limit(len(frame), len(values)),
            "With many rows, the test also finds small differences that are not important. Look at the skewness.",
        ],
        metrics=[
            metric("Shapiro-Wilk W" if small else "D'Agostino K²", result.statistic),
            metric("p-value", result.pvalue),
            metric("Rows", len(values)),
            metric("Skewness", skew),
            metric("Excess kurtosis", kurtosis),
        ],
        conclusion=verdict(
            result.pvalue,
            f"the values of `{column}` do not have a normal distribution.",
            f"the data do not show that `{column}` is not normal.",
        ),
    )


def design(frame, features: list[str]) -> tuple[Any, list[str]]:
    """Makes the numbers that a regression reads. A category becomes one column of 0 and 1 for each value,
    apart from the most frequent one. The other values compare with it."""
    import pandas as pd
    from pandas.api import types

    columns, notes = {}, []
    for name in features:
        values = frame[name]
        if types.is_numeric_dtype(values) and not types.is_bool_dtype(values):
            columns[name] = values.astype(float)
            continue
        if types.is_datetime64_any_dtype(values):
            raise UserError(f"The column `{name}` has dates. Add a column with the month or the year first.")
        labels = as_labels(values)
        counts = labels.value_counts()
        if len(counts) > MAX_LEVELS:
            raise UserError(f"The column `{name}` has {len(counts)} categories. The maximum is {MAX_LEVELS}. Group the small categories first.")
        for level in counts.index[1:]:
            columns[f"{name}: {level}"] = (labels == level).astype(float)
        if len(counts) > 1:
            notes.append(f"The values of `{name}` compare with `{counts.index[0]}`, the most frequent one.")
    frame = pd.DataFrame(columns)
    constant = [c for c in frame.columns if frame[c].nunique() < 2]
    if constant:
        raise UserError(f"The column `{constant[0]}` has only one value in the complete rows.")
    return frame, notes


def complete(frame, target: str, features: list[str]):
    import numpy as np

    if not 1 <= len(features) <= MAX_FEATURES:
        raise UserError(f"Select from 1 to {MAX_FEATURES} features.")
    return frame[[target, *features]].replace([np.inf, -np.inf], np.nan).dropna()


def inflation(x) -> list[tuple[str, float]]:
    """The variance inflation of each feature: how much the other features repeat its information."""
    from statsmodels.stats.outliers_influence import variance_inflation_factor

    values = x.to_numpy()
    return [(name, float(variance_inflation_factor(values, i))) for i, name in enumerate(x.columns) if name != "const"]


def repeated(x) -> dict[str, Any]:
    worst = max(inflation(x), key=lambda item: item[1])
    ok = worst[1] < 5
    detail = f"The highest variance inflation is {text(worst[1], 3)}, in `{worst[0]}`. The usual maximum is 5."
    return assumption("The features do not repeat information", ok, detail if ok else f"{detail} The coefficient of this feature is not reliable.")


def regression(frame, target: str, features: list[str]):
    """A linear regression. A feature can be a number or a category."""
    import numpy as np
    import statsmodels.api as sm
    from scipy import stats
    from statsmodels.stats.diagnostic import het_breuschpagan

    as_numbers(frame, target)
    rows = complete(frame, target, features)
    x, notes = design(rows, features)
    n, k = x.shape
    if n <= k + 1:
        raise UserError(f"The regression needs more than {k + 1} complete rows.")
    x = sm.add_constant(x, has_constant="add")
    if np.linalg.matrix_rank(x.to_numpy()) < k + 1:
        raise UserError("Two or more features are linear combinations of each other.")
    y = rows[target].astype(float)
    plain = sm.OLS(y, x).fit()
    exact = plain.ssr <= 1e-12 * max(plain.centered_tss, 1e-300)
    # The errors usually change with the size of the prediction. Then the usual intervals are too small.
    uneven = None if exact else number(het_breuschpagan(plain.resid, x)[1])
    robust = uneven is not None and uneven < ALPHA
    model = sm.OLS(y, x).fit(cov_type="HC3") if robust else plain
    low_high = model.conf_int().to_numpy()
    skew = 0.0 if exact else number(stats.skew(plain.resid)) or 0.0
    normal = n >= max(30, 25 * skew * skew)
    r2 = plain.rsquared
    size = size_name(r2, 0.02, 0.13, 0.26)
    f_p = number(plain.f_pvalue)
    terms = ["Intercept", *x.columns[1:]]
    return answer(
        method="Linear regression (ordinary least squares)",
        reason="It gives the change of a number for each feature, when the other features do not change."
        + (" The errors are not even, so the intervals use the robust method HC3." if robust else ""),
        hypothesis=f"No feature is related to `{target}`.",
        assumptions=[
            repeated(x),
            assumption("Even errors", None if uneven is None else not robust, "The errors have the same size for all the predictions." if not robust else f"The size of the errors changes (Breusch-Pagan p-value: {p_text(uneven)}). Datara used robust intervals."),
            assumption("Sufficient rows for the errors", normal, f"{n} rows. Skewness of the errors: {text(skew, 2)}."),
            assumption("A straight line", None, "The regression reads only straight relations. Compare it with a model of Machine learning."),
        ],
        effect=effect_of(f"Part of the variation of {target} that the features explain (R²)", r2, size),
        limits=[*blank_limit(len(frame), n), *notes, NOT_A_CAUSE],
        metrics=[metric("R²", r2), metric("Adjusted R²", plain.rsquared_adj), metric("F", plain.fvalue), metric("p-value", f_p), metric("Rows", n)],
        table={
            "columns": ["Term", "Coefficient", "Lower 95%", "Upper 95%", "Standard error", "t", "p-value"],
            "rows": [
                [term, text(model.params.iloc[i]), text(low_high[i][0]), text(low_high[i][1]), text(model.bse.iloc[i]), text(model.tvalues.iloc[i]), p_text(model.pvalues.iloc[i])]
                for i, term in enumerate(terms)
            ],
        },
        conclusion=verdict(f_p, f"the features explain {percent(r2)} of the variation of `{target}`.", "the data do not show that the features explain the target.", size),
    )


def two_values(values, column: str, positive: str | None) -> tuple[Any, str, str]:
    """Reads a yes or no column. Returns 0 and 1, the text of 1 and the text of 0."""
    labels = as_labels(values)
    found = sorted(labels.dropna().unique())
    if len(found) != 2:
        raise UserError(f"The column `{column}` has {len(found)} different values. The question needs a column with 2 values, for example yes and no.")
    if positive is None:
        positive = positive_of(labels)
    if positive not in found:
        raise UserError(f"The column `{column}` does not have the value `{positive}`.")
    return (labels == positive).astype(float), positive, next(v for v in found if v != positive)


def logistic(frame, target: str, features: list[str], positive: str | None = None):
    """A logistic regression: what changes the chance of a yes."""
    import warnings

    import numpy as np
    import statsmodels.api as sm
    from scipy import stats
    from statsmodels.tools.sm_exceptions import ConvergenceWarning, PerfectSeparationError, PerfectSeparationWarning

    rows = complete(frame, target, features)
    y, yes, _ = two_values(rows[target], target, positive)
    x, notes = design(rows, features)
    n, k = x.shape
    events = int(min(y.sum(), n - y.sum()))
    if n <= k + 1 or events < 2:
        raise UserError(f"The regression needs more than {k + 1} complete rows and 2 or more rows of each result.")
    # A feature with large numbers makes the search slow, so the search uses equal scales.
    scale = x.std(ddof=0)
    scaled = sm.add_constant(x / scale, has_constant="add")
    if np.linalg.matrix_rank(scaled.to_numpy()) < k + 1:
        raise UserError("Two or more features are linear combinations of each other.")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", ConvergenceWarning)
            warnings.simplefilter("error", PerfectSeparationWarning)
            model = sm.Logit(y, scaled).fit(disp=0, maxiter=200)
    except (PerfectSeparationError, PerfectSeparationWarning, ConvergenceWarning, np.linalg.LinAlgError) as error:
        raise UserError(
            "One feature, or a group of features, tells the result without an error, so the regression has no answer. "
            "Look for a feature that Datara knows only after the result, and remove it."
        ) from error
    chances = model.predict(scaled).to_numpy()
    # The chance that a row with a yes has a higher prediction than a row with a no.
    ranks = stats.rankdata(chances)
    ones = y.to_numpy() == 1
    auc = (ranks[ones].sum() - ones.sum() * (ones.sum() + 1) / 2) / (ones.sum() * (~ones).sum())
    bounds = model.conf_int().to_numpy()
    table = []
    for i, name in enumerate(x.columns, start=1):
        unit = 1 / scale.iloc[i - 1]
        ratio, low, high = (math.exp(min(700.0, value * unit)) for value in (model.params.iloc[i], *bounds[i]))
        table.append([name, text(ratio), text(low), text(high), p_text(model.pvalues.iloc[i])])
    needed = 10 * k
    size = "weak" if auc < 0.7 else "good" if auc < 0.8 else "very good"
    return answer(
        method="Logistic regression",
        reason=f"The target has two values. The regression gives how each feature changes the odds of `{yes}`.",
        hypothesis=f"No feature is related to `{target}`.",
        assumptions=[
            repeated(sm.add_constant(x, has_constant="add")),
            assumption("Sufficient rows of each result", events >= needed, f"The smallest result has {events} rows. The usual minimum is 10 for each feature: {needed}."),
            assumption("A straight line in the odds", None, "The regression reads only straight relations. Compare it with a model of Machine learning."),
        ],
        effect=effect_of(f"Chance that a row with {yes} has a higher prediction than a row without it (AUC)", auc, f"{size} (50% is chance)"),
        limits=[
            *blank_limit(len(frame), n),
            *notes,
            "An odds ratio of 2 doubles the odds, not the chance. A value below 1 lowers them.",
            "The AUC is from the same rows as the regression, so it is a little too high.",
            NOT_A_CAUSE,
        ],
        metrics=[metric("AUC", auc), metric("Pseudo R² (McFadden)", model.prsquared), metric("p-value", model.llr_pvalue), metric("Rows", n), metric(f"Share of {yes}", y.mean())],
        table={"columns": ["Term", "Odds ratio", "Lower 95%", "Upper 95%", "p-value"], "rows": table},
        conclusion=verdict(model.llr_pvalue, f"the features help to tell which rows have `{yes}`.", f"the data do not show that the features change the chance of `{yes}`."),
    )


def ab_test(frame, variant: str, outcome: str, control: str | None = None, positive: str | None = None):
    """Compares two variants of an experiment. The outcome is a yes or no, or a number."""
    import pandas as pd
    from pandas.api import types
    from scipy import stats
    from statsmodels.stats.proportion import confint_proportions_2indep

    values = pd.DataFrame({"variant": as_labels(frame[variant]), "outcome": frame[outcome]}).dropna()
    names = sorted(values["variant"].unique())
    if len(names) != 2:
        raise UserError(f"The column `{variant}` has {len(names)} variants. The question needs 2. For more variants, compare the groups.")
    if control is None:
        usual = ("a", "control", "0", "false", "original", "old")
        control = next((v for v in names if v.strip().lower() in usual), names[0])
    if control not in names:
        raise UserError(f"The column `{variant}` does not have the value `{control}`.")
    other = next(v for v in names if v != control)
    binary = values["outcome"].nunique() <= 2
    if binary:
        result, yes, _ = two_values(values["outcome"], outcome, positive)
    elif types.is_numeric_dtype(values["outcome"]):
        result = as_numbers(values, "outcome")
    else:
        raise UserError(f"The column `{outcome}` must have two values or numbers.")
    a, b = (result[values["variant"] == name].to_numpy() for name in (control, other))
    if min(len(a), len(b)) < 10:
        raise UserError("Each variant needs 10 or more rows.")
    n = len(a) + len(b)
    split_p = stats.binomtest(len(a), n, 0.5).pvalue
    fair = split_p >= 0.001
    checks = [
        assumption("An equal split", fair, f"{control}: {len(a)} rows. {other}: {len(b)} rows. p-value of an equal split: {p_text(split_p)}."),
        assumption("One row for each person", None, "A person with two rows, or in the two variants, makes the result wrong. The data cannot show this."),
    ]
    limits = blank_limit(len(frame), n)
    if not fair:
        limits.append("The variants do not have the same number of rows. If the plan was half and half, the experiment has an error, and its result is not reliable.")
    base, mean = a.mean(), b.mean()
    if binary:
        pooled = result.mean()
        error = math.sqrt(pooled * (1 - pooled) * (1 / len(a) + 1 / len(b)))
        if error == 0:
            raise UserError(f"All the rows have the same value in `{outcome}`.")
        z = (mean - base) / error
        p_value = 2 * stats.norm.sf(abs(z))
        low, high = confint_proportions_2indep(b.sum(), len(b), a.sum(), len(a), method="newcomb")
        spread = pooled * (1 - pooled)
        counts = min(a.sum(), len(a) - a.sum(), b.sum(), len(b) - b.sum())
        checks.append(assumption("Sufficient rows of each result", counts >= 5, f"The smallest count of a result is {int(counts)}. The minimum is 5."))
        method, reason = "Test of two proportions", f"The outcome has two values, so the test compares the share of `{yes}`."
        numbers = [metric("z", z), metric("p-value", p_value), metric(f"Rate of {control}", base), metric(f"Rate of {other}", mean)]
        table = {
            "columns": ["Variant", "Rows", yes, "Rate"],
            "rows": [[name, str(len(v)), str(int(v.sum())), f"{v.mean() * 100:.2f}%"] for name, v in ((control, a), (other, b))],
        }
        name = f"Rate of {other} minus rate of {control}"
    else:
        found = two_means(b, a)
        p_value, low, high = found["p"], found["low"], found["high"]
        spread = (a.var(ddof=1) + b.var(ddof=1)) / 2
        ok, detail = zip(*(shape(v) for v in (a, b)))
        checks.append(assumption("The mean is a good summary", None if None in ok else all(ok), " ".join(f"{name}: {d}" for name, d in zip((control, other), detail))))
        method, reason = "Welch t-test", "The outcome is a number, so the test compares the means. A total, for example the revenue, comes from the mean."
        numbers = [metric("t", found["t"]), metric("p-value", p_value), metric(f"Mean of {control}", base), metric(f"Mean of {other}", mean)]
        table = summary_table({control: a, other: b})
        name = f"Mean of {other} minus mean of {control}"
    lift = (mean - base) / abs(base) if base else None
    if lift is not None:
        numbers.append(metric("Relative change", lift))
    difference = mean - base
    if number(p_value) is not None and p_value >= ALPHA:
        detectable = (Z_ALPHA + Z_POWER) * math.sqrt(spread * (1 / len(a) + 1 / len(b)))
        limits.append(f"With these rows, the experiment finds a difference of {text(detectable)} or more in 80% of the cases. A smaller difference can exist.")
        if difference:
            needed = math.ceil(2 * spread * ((Z_ALPHA + Z_POWER) / difference) ** 2)
            limits.append(f"If the real difference is the one of these data, each variant needs {needed:,} rows.")
    limits.append("Decide the number of rows before the experiment. If you stop when the result is good, the p-value is wrong.")
    change = "" if lift is None else f" ({lift * 100:+.1f}%)"
    better = other if difference > 0 else control
    return answer(
        method=method,
        reason=reason,
        hypothesis=f"`{outcome}` is equal in {control} and in {other}.",
        assumptions=checks,
        effect=effect_of(name, difference, f"relative change{change}" if change else "no relative change", low, high),
        limits=limits,
        metrics=numbers,
        table=table,
        conclusion=verdict(
            p_value,
            f"{better} has the higher {'rate' if binary else 'mean'}. {other} changes it{change}.".replace("  ", " "),
            f"the experiment does not show a difference between {control} and {other}.",
        ),
    )


def survival(frame, duration: str, event: str | None = None, group: str | None = None):
    """The time until an event. A row without the event tells that the time was longer, so it stays."""
    import numpy as np
    import pandas as pd
    from statsmodels.duration.hazard_regression import PHReg
    from statsmodels.duration.survfunc import SurvfuncRight, survdiff

    values = pd.DataFrame({"time": as_numbers(frame, duration)})
    yes = None
    if event:
        flags, yes, _ = two_values(frame[event], event, None)
        values["event"] = flags.where(frame[event].notna())
    else:
        values["event"] = 1.0
    values["group"] = as_labels(frame[group]) if group else "All"
    values = values.dropna()
    if (values["time"] < 0).any():
        raise UserError(f"The column `{duration}` has negative times.")
    if len(values) < 5 or values["event"].sum() < 2:
        raise UserError("The question needs 5 or more rows, and 2 or more rows with the event.")
    sizes = values["group"].value_counts()
    if len(sizes) > 8:
        raise UserError(f"The column `{group}` has {len(sizes)} groups. The maximum is 8.")
    curve, summary = [], []
    for name in sizes.index:
        part = values[values["group"] == name]
        found = SurvfuncRight(part["time"].to_numpy(), part["event"].to_numpy())
        # The interval with the log-log method stays between 0 and 1.
        chance = np.clip(found.surv_prob, 1e-12, 1 - 1e-12)
        with np.errstate(divide="ignore", invalid="ignore"):
            error = found.surv_prob_se / (chance * np.abs(np.log(chance)))
            low, high = chance ** np.exp(Z_ALPHA * error), chance ** np.exp(-Z_ALPHA * error)
        points = [(0.0, len(part), 1.0, 1.0, 1.0)]
        points += list(zip(found.surv_times, found.n_risk, found.surv_prob, np.nan_to_num(low, nan=0.0), np.nan_to_num(high, nan=0.0)))
        step = math.ceil(len(points) / (MAX_CURVE_POINTS // len(sizes)))
        points = points[::step] + ([points[-1]] if (len(points) - 1) % step else [])
        curve += [[str(name), text(t, 6), str(int(risk)), text(p, 6), text(lo, 6), text(hi, 6)] for t, risk, p, lo, hi in points]
        median = found.surv_times[found.surv_prob <= 0.5]
        events = int(part["event"].sum())
        summary.append([str(name), str(len(part)), str(events), text(median[0], 6) if len(median) else "Not reached", percent(1 - events / len(part))])
    censored = len(values) - int(values["event"].sum())
    checks = [
        assumption("The rows without the event are like the others", None, "The time of a row that left the study must not depend on its risk. The data cannot show this."),
        assumption("Sufficient events", values["event"].sum() >= 10 * len(sizes), f"{int(values['event'].sum())} rows with the event in {len(sizes)} groups."),
    ]
    limits = blank_limit(len(frame), len(values))
    limits.append("The end of each curve has few rows, so it is less reliable.")
    metrics = [metric("Rows", len(values)), metric("Rows with the event", values["event"].sum()), metric("Rows without the event", censored)]
    effect, hypothesis, p_value, ratio = None, None, None, None
    name = f"`{yes}` in `{event}`" if event else "the event"
    if len(sizes) > 1:
        statistic, p_value = survdiff(values["time"], values["event"], values["group"])
        metrics += [metric("Log-rank chi-square", statistic), metric("p-value", p_value)]
        hypothesis = f"The time until {name} is equal in all the groups of `{group}`."
        limits.append(NOT_A_CAUSE)
    if len(sizes) == 2:
        first, second = sizes.index
        fit = PHReg(values["time"].to_numpy(), (values["group"] == first).astype(float).to_numpy()[:, None], status=values["event"].to_numpy(), ties="efron").fit()
        (low, high), ratio = fit.conf_int()[0], math.exp(min(700.0, fit.params[0]))
        size = "no difference is 1"
        effect = effect_of(f"Risk of the event in {first} against {second} (hazard ratio)", ratio, size, math.exp(min(700.0, low)), math.exp(min(700.0, high)))
        limits.append("The hazard ratio is one number for all the time. If the curves cross, do not use it.")
    if len(sizes) > 1:
        different = f"{name} is usually sooner in {sizes.index[0 if ratio > 1 else 1]}." if ratio else "the time until the event is different between the groups."
        conclusion = verdict(p_value, different, "the data do not show a difference between the groups.")
    else:
        median = summary[0][3]
        half = f"Half of the rows had {name} before {median}." if median != "Not reached" else f"Less than half of the rows had {name}."
        conclusion = f"{half} {censored} of {len(values)} rows did not have it."
    return answer(
        method="Kaplan-Meier curve" + (" and log-rank test" if len(sizes) > 1 else ""),
        reason="Some rows do not have the event yet. This method uses the time of these rows, and a mean does not." if censored else "The method gives the part of the rows without the event at each time.",
        hypothesis=hypothesis,
        assumptions=checks,
        effect=effect,
        limits=limits,
        metrics=metrics,
        table={"columns": ["Group", "Time", "Rows at risk", "Without the event", "Lower 95%", "Upper 95%"], "rows": curve},
        details={"columns": ["Group", "Rows", "With the event", "Median time", "Without the event"], "rows": summary},
        conclusion=conclusion,
    )


def simulation(series, fit, unit: str, value: str, horizon: int, target: float | None):
    """Simulates the total of the next periods, and gives the chance of a target."""
    import numpy as np

    model = fit(series)
    # The errors of the past are too small, because the model saw these rows. The number of its parameters corrects them.
    used = sum(p is not None and not np.isnan(p) for p in (model.params[k] for k in ("smoothing_level", "smoothing_trend", "smoothing_seasonal", "damping_trend"))) + 2 + len(model.params["initial_seasons"])
    errors = np.asarray(model.resid) * math.sqrt(len(series) / max(1, len(series) - used))
    drawn = np.random.default_rng(0).choice(errors, (horizon, SIMULATIONS))
    paths = np.asarray(model.simulate(horizon, anchor="end", repetitions=SIMULATIONS, error="add", random_errors=drawn))
    # The sum cannot be less than 0 if the past was never less than 0.
    if series.min() >= 0:
        paths = np.clip(paths, 0, None)
    totals = paths.reshape(horizon, -1).sum(axis=0)
    # The same forecast from earlier dates shows the real error. If it is larger, the range must be larger.
    n = len(series)
    starts = [n - horizon - back for back in range(CHECKS) if n - horizon - back >= max(12, n // 2)]
    misses = [float(series.iloc[start : start + horizon].sum() - fit(series.iloc[:start]).forecast(horizon).sum()) for start in starts]
    center = np.median(totals)
    if misses and totals.std() > 0:
        totals = center + (totals - center) * max(1.0, math.sqrt(np.mean(np.square(misses))) / totals.std())
        if series.min() >= 0:
            totals = np.clip(totals, 0, None)
    counts, edges = np.histogram(totals, bins=BINS)
    p10, p50, p90 = np.percentile(totals, [10, 50, 90])
    metrics = [metric("Low (10%)", p10), metric("Middle (50%)", p50), metric("High (90%)", p90), metric("Periods of history", len(series))]
    span = f"the next {horizon} {unit}s"
    if target is None:
        conclusion = f"The total of {value} in {span} is between {total_text(p10)} and {total_text(p90)} in 80% of the simulations."
        effect = None
    else:
        chance = float((totals >= target).mean())
        metrics.insert(0, metric("Chance of the target", chance))
        shown = "less than 1%" if chance < 0.01 else "more than 99%" if chance > 0.99 else percent(chance)
        conclusion = f"The total of {value} in {span} gets to {total_text(target)} in {shown} of the simulations. The middle result is {total_text(p50)}."
        low, high = np.percentile(totals, [2.5, 97.5]) - target
        effect = effect_of("Middle result minus the target", p50 - target, f"chance of the target: {shown}", low, high)
    last = series.iloc[-horizon:].sum() if len(series) >= horizon else None
    if last is not None:
        metrics.append(metric(f"Total of the last {horizon} {unit}s", last))
    return answer(
        method=f"Simulation of {SIMULATIONS:,} futures with Holt-Winters",
        reason="Each simulation continues the trend and the season of the past, with random errors that already occurred.",
        assumptions=[
            assumption("Sufficient history", len(series) >= 24, f"{len(series)} {unit}s of history. The usual minimum is 24."),
            assumption(
                "The method is correct in the past",
                None if not misses else float(np.mean([p10 - center <= miss <= p90 - center for miss in misses])) >= 0.5,
                f"Datara made the same forecast from {len(misses)} earlier dates. The mean error of the total was {total_text(np.mean(np.abs(misses)))}."
                if misses
                else "The history is too short to make the same forecast from an earlier date.",
            ),
            assumption("The future is like the past", None, "The simulation does not know new prices, new competitors or new rules."),
        ],
        effect=effect,
        limits=["The last period can be incomplete. If it is, remove it before the simulation."],
        metrics=metrics,
        table={"columns": ["From", "To", "Simulations"], "rows": [[text(edges[i], 6), text(edges[i + 1], 6), str(int(c))] for i, c in enumerate(counts)]},
        conclusion=conclusion,
    )
