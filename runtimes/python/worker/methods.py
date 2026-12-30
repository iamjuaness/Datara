"""The methods of research of stage 32: designs with some factors, counts, causes and customers."""

from __future__ import annotations

import math
from typing import Any

from common import ALPHA, UserError, metric, number, p_text, percent, text, total_text
from research import (
    MAX_LEVELS,
    NOT_A_CAUSE,
    answer,
    as_labels,
    as_numbers,
    assumption,
    blank_limit,
    choose,
    complete,
    design,
    effect_of,
    holm,
    normality,
    pair_table,
    repeated,
    shape,
    size_name,
    split,
    summary_table,
    two_values,
    verdict,
)

INDEPENDENT = "Each row must be a different person, order or object. The data cannot show this."
MAX_REPEATS = 20
MAX_BASKETS = 200_000
MAX_ITEMS = 200
MAX_RULES = 50


def levels(frame, column: str):
    """The groups of a factor of a design."""
    labels = as_labels(frame[column])
    count = labels.nunique()
    if not 2 <= count <= MAX_LEVELS:
        raise UserError(f"The column `{column}` has {count} groups. The question needs from 2 to {MAX_LEVELS}.")
    return labels


def variance_method(method: str, groups: list[Any]) -> tuple[bool, float | None, str]:
    """Selects the usual F test, or the one that does not need equal variances."""
    from scipy import stats

    p_value = number(stats.levene(*groups, center="median").pvalue) if all(len(g) > 1 for g in groups) else None
    uneven = p_value is not None and p_value < ALPHA
    if method == "auto":
        why = f"Brown-Forsythe p-value: {p_text(p_value)}"
        return uneven, p_value, f"The variances of the groups are different ({why}), so Datara uses robust errors (HC3)." if uneven else f"The variances of the groups are similar ({why}), so Datara uses the usual F test."
    if method not in ("classic", "robust"):
        raise UserError(f"The method `{method}` is not known.")
    return method == "robust", p_value, "You selected the robust errors (HC3)." if method == "robust" else "You selected the usual F test."


def partial_eta(table, name: str) -> float:
    whole = table.loc[name, "sum_sq"] + table.loc["Residual", "sum_sq"]
    return float(table.loc[name, "sum_sq"] / whole) if whole > 0 else 0.0


def variance_table(model, robust: bool, names: dict[str, str]) -> tuple[Any, list[list[str]]]:
    """The table of the analysis of variance (type 2). The size of an effect always uses the usual sums."""
    from statsmodels.stats.anova import anova_lm

    plain = anova_lm(model, typ=2)
    used = anova_lm(model, typ=2, robust="hc3") if robust else plain
    rows = [[names[k], text(used.loc[k, "df"]), text(used.loc[k, "F"]), p_text(used.loc[k, "PR(>F)"]), percent(partial_eta(plain, k))] for k in names]
    return (plain, used), rows


VARIANCE_COLUMNS = ["Source", "Degrees of freedom", "F", "p-value", "Part of the variation that it explains"]


def two_factors(frame, column: str, first: str, second: str, method: str = "auto"):
    """The effect of two groups on a number, and if one changes the effect of the other."""
    import pandas as pd
    from statsmodels.formula.api import ols

    rows = pd.DataFrame({"y": as_numbers(frame, column), "a": levels(frame, first), "b": levels(frame, second)}).dropna()
    counts = pd.crosstab(rows["a"], rows["b"])
    if (counts < 2).to_numpy().any():
        a, b = next((a, b) for a in counts.index for b in counts.columns if counts.loc[a, b] < 2)
        raise UserError(f"Each combination needs 2 or more rows. The combination of {a} and {b} has {counts.loc[a, b]}.")
    groups = {f"{a}, {b}": part["y"].to_numpy() for (a, b), part in rows.groupby(["a", "b"])}
    robust, uneven, reason = variance_method(method, list(groups.values()))
    model = ols("y ~ C(a) * C(b)", rows).fit()
    if model.ssr <= 0:
        raise UserError(f"The values of `{column}` do not change in the combinations, so a test is not possible.")
    names = {"C(a)": first, "C(b)": second, "C(a):C(b)": f"{first} and {second} together"}
    (plain, used), table = variance_table(model, robust, names)
    joint = float(used.loc["C(a):C(b)", "PR(>F)"])
    depends = joint < ALPHA
    share = partial_eta(plain, "C(a):C(b)")
    size = size_name(share, 0.01, 0.06, 0.14)
    ok, detail = shape(model.resid.to_numpy())
    alone = [f"`{names[k]}` {'changes' if used.loc[k, 'PR(>F)'] < ALPHA else 'does not show a change of'} `{column}` (p-value: {p_text(used.loc[k, 'PR(>F)'])})" for k in ("C(a)", "C(b)")]
    result = (
        f"The effect of `{first}` on `{column}` depends on `{second}` (p-value: {p_text(joint)}). The effect is {size}. Read the mean of each combination, and not the mean of one column."
        if depends
        else f"The data do not show that the effect of `{first}` depends on `{second}` (p-value: {p_text(joint)}). {alone[0]}. {alone[1]}."
    )
    return answer(
        method="Two-factor ANOVA with interaction" + (", robust errors" if robust else ""),
        reason=f"It tests the two groups at the same time, and if one changes the effect of the other. {reason}",
        hypothesis=f"The effect of `{first}` on `{column}` is equal for all the values of `{second}`.",
        assumptions=[
            assumption("Independent rows", None, INDEPENDENT),
            assumption("Equal variances", uneven is None or uneven >= ALPHA or robust, f"Brown-Forsythe p-value: {p_text(uneven)}." + (" The robust errors do not need equal variances." if robust else "")),
            assumption("The mean is a good summary", ok, detail),
        ],
        effect=effect_of("Part of the variation that the two columns explain only together", share, f"{size} (partial eta squared)"),
        limits=[*blank_limit(len(frame), len(rows)), "With groups of different sizes, each effect is the one after the other effect (sums of type 2).", NOT_A_CAUSE],
        metrics=[metric("F of the interaction", used.loc["C(a):C(b)", "F"]), metric("p-value", joint), metric("Rows", len(rows))],
        table=summary_table(groups),
        details={"columns": VARIANCE_COLUMNS, "rows": table},
        conclusion=result,
    )


def ancova(frame, column: str, group: str, covariates: list[str], method: str = "auto"):
    """Compares the groups as if they had the same value in the other columns."""
    import pandas as pd
    from statsmodels.formula.api import ols
    from statsmodels.stats.anova import anova_lm

    rows = pd.DataFrame({"y": as_numbers(frame, column), "g": levels(frame, group), **{f"x{i}": as_numbers(frame, c) for i, c in enumerate(covariates)}}).dropna()
    xs = [f"x{i}" for i in range(len(covariates))]
    names = rows["g"].value_counts()
    if names.min() < 3 or len(rows) <= len(names) * (1 + len(xs)) + 1:
        raise UserError("Each group needs more rows with all the values.")
    for x, name in zip(xs, covariates):
        if rows[x].nunique() < 2:
            raise UserError(f"All the values of `{name}` are equal.")
    model = ols(f"y ~ C(g) + {' + '.join(xs)}", rows).fit()
    robust, uneven, reason = variance_method(method, [part.to_numpy() for _, part in model.resid.groupby(rows["g"])])
    slopes = ols("y ~ " + " + ".join(f"C(g) * {x}" for x in xs), rows).fit()
    slope_p = float(anova_lm(model, slopes)["Pr(>F)"].iloc[1])
    (plain, used), table = variance_table(model, robust, {"C(g)": group, **dict(zip(xs, covariates))})
    p_value = float(used.loc["C(g)", "PR(>F)"])
    share = partial_eta(plain, "C(g)")
    size = size_name(share, 0.01, 0.06, 0.14)
    fit = ols(f"y ~ C(g) + {' + '.join(xs)}", rows).fit(cov_type="HC3") if robust else model
    # Each group with the mean of all the rows in the other columns.
    places = pd.DataFrame({"g": names.index, **{x: rows[x].mean() for x in xs}})
    found = fit.get_prediction(places).summary_frame(alpha=0.05)
    raw = rows.groupby("g")["y"].mean()
    order = found["mean"].sort_values(ascending=False).index
    means = [[str(places.loc[i, "g"]), str(names.iloc[i]), text(raw[places.loc[i, "g"]]), text(found.loc[i, "mean"]), text(found.loc[i, "mean_ci_lower"]), text(found.loc[i, "mean_ci_upper"])] for i in order]
    ok, detail = shape(model.resid.to_numpy())
    return answer(
        method="Analysis of covariance (ANCOVA)" + (", robust errors" if robust else ""),
        reason=f"It compares the means of the groups as if they had the same {', '.join(covariates)}. {reason}",
        hypothesis=f"With equal {', '.join(covariates)}, the mean of `{column}` is equal in all the groups of `{group}`.",
        assumptions=[
            assumption("Independent rows", None, INDEPENDENT),
            assumption("The same line in each group", slope_p >= ALPHA, f"p-value of different slopes: {p_text(slope_p)}." + ("" if slope_p >= ALPHA else " The difference between the groups depends on the other columns, so one adjusted mean does not describe it.")),
            assumption("Equal variances", uneven is None or uneven >= ALPHA or robust, f"Brown-Forsythe p-value of the errors: {p_text(uneven)}."),
            assumption("The mean is a good summary", ok, detail),
        ],
        effect=effect_of(f"Part of the variation that {group} explains after the other columns", share, f"{size} (partial eta squared)"),
        limits=[*blank_limit(len(frame), len(rows)), "Do not adjust for a column that the group itself changes.", NOT_A_CAUSE],
        metrics=[metric("F", used.loc["C(g)", "F"]), metric("p-value", p_value), metric("Rows", len(rows))],
        table={"columns": ["Group", "Rows", "Mean", "Adjusted mean", "Lower 95%", "Upper 95%"], "rows": means},
        details={"columns": VARIANCE_COLUMNS, "rows": table},
        conclusion=verdict(p_value, f"after the adjustment, the groups are different. {means[0][0]} has the highest adjusted mean ({means[0][3]}).", "after the adjustment, the data do not show a difference between the groups.", size),
    )


def repeated_measures(frame, columns: list[str], method: str = "auto"):
    """Compares three or more numbers of the same row."""
    import numpy as np
    import pandas as pd
    from scipy import stats

    if not 3 <= len(columns) <= MAX_REPEATS:
        raise UserError(f"Select from 3 to {MAX_REPEATS} number columns. For two columns, use the question about before and after.")
    rows = pd.DataFrame({c: as_numbers(frame, c) for c in columns}).dropna()
    n, k = rows.shape
    if n < 3:
        raise UserError("The question needs 3 or more rows with all the values.")
    y = rows.to_numpy()
    errors = y - y.mean(axis=1, keepdims=True) - y.mean(axis=0) + y.mean()
    if (errors**2).sum() <= 0:
        raise UserError("The change is equal in all the rows, so a test is not possible.")
    means, reason = choose(method, [("the errors", *shape(errors.ravel()))], "The ANOVA of repeated measures", "The Friedman test")
    blocks = [assumption("The values of a row are of the same object", None, "Each row must be one person or object, with all its values. The data cannot show this.")]
    limits = [*blank_limit(len(frame), n), "Without a group that did not change, another cause can explain the change."]
    pairs = []
    if means:
        between = n * ((y.mean(axis=0) - y.mean()) ** 2).sum()
        within = (errors**2).sum()
        f = (between / (k - 1)) / (within / ((n - 1) * (k - 1)))
        # The correction of Greenhouse and Geisser, because the changes between two columns can have different variances.
        cov = np.cov(y, rowvar=False)
        centered = cov - cov.mean(axis=0) - cov.mean(axis=1)[:, None] + cov.mean()
        epsilon = min(1.0, max(1 / (k - 1), np.trace(centered) ** 2 / ((k - 1) * (centered**2).sum())))
        p_value = float(stats.f.sf(f, epsilon * (k - 1), epsilon * (n - 1) * (k - 1)))
        share, size_label = between / (between + within), "partial eta squared"
        size = size_name(share, 0.01, 0.06, 0.14)
        numbers = [metric("F", f), metric("p-value", p_value), metric("Greenhouse-Geisser epsilon", epsilon), metric("Rows", n)]
        blocks.append(assumption("The changes have the same variance", bool(epsilon >= 0.9), f"Epsilon is {text(epsilon, 2)}, and 1 is equal variances. The p-value has the correction."))
        blocks.append(assumption("The mean is a good summary", *shape(errors.ravel())))
        name = "ANOVA of repeated measures"
        middles, word = y.mean(axis=0), "mean"
        test = lambda a, b: stats.ttest_rel(a, b).pvalue  # noqa: E731
    else:
        result = stats.friedmanchisquare(*y.T)
        p_value, share, size_label = float(result.pvalue), result.statistic / (n * (k - 1)), "Kendall's W"
        size = size_name(share, 0.1, 0.3, 0.5)
        numbers = [metric("Friedman chi-square", result.statistic), metric("p-value", p_value), metric("Rows", n)]
        blocks.append(assumption("The order of the values", True, "The test reads only the order in each row, so extreme values do not change it."))
        name = "Friedman test"
        middles, word = np.median(y, axis=0), "median"
        test = lambda a, b: stats.wilcoxon(a, b).pvalue if np.ptp(a - b) or a[0] != b[0] else 1.0  # noqa: E731
    for i in range(k):
        for j in range(i + 1, k):
            p = number(test(y[:, i], y[:, j]))
            pairs.append((1.0 if p is None else p, [columns[i], columns[j], text(np.mean(y[:, i] - y[:, j]) if means else np.median(y[:, i] - y[:, j]))]))
    pairs.sort(key=lambda pair: pair[0])
    corrected = [(p, cells) for p, (_, cells) in zip(holm([p for p, _ in pairs]), pairs)]
    high, low = int(np.argmax(middles)), int(np.argmin(middles))
    return answer(
        method=name,
        reason=reason,
        hypothesis=f"The {word}s of {', '.join(f'`{c}`' for c in columns)} are equal.",
        assumptions=blocks,
        effect=effect_of("Part of the variation in the rows that the columns explain", share, f"{size} ({size_label})"),
        limits=limits,
        metrics=numbers,
        table=summary_table({c: y[:, i] for i, c in enumerate(columns)}),
        details=pair_table(["Column A", "Column B", f"{word.capitalize()} of A minus B"], corrected),
        conclusion=verdict(p_value, f"one or more columns are different. `{columns[high]}` has the highest {word} ({text(middles[high])}), and `{columns[low]}` has the lowest ({text(middles[low])}).", "the data do not show a difference between the columns.", size),
    )


def explained(frame, target: str, features: list[str]):
    """The target and the features of a regression, with a constant."""
    import numpy as np
    import statsmodels.api as sm

    as_numbers(frame, target)
    rows = complete(frame, target, features)
    x, notes = design(rows, features)
    n, k = x.shape
    if n <= k + 2:
        raise UserError(f"The regression needs more than {k + 2} complete rows.")
    x = sm.add_constant(x, has_constant="add")
    if np.linalg.matrix_rank(x.to_numpy()) < k + 1:
        raise UserError("Two or more features are linear combinations of each other.")
    return rows, rows[target].astype(float), x, notes


def counts(frame, target: str, features: list[str], method: str = "auto"):
    """What changes a number of events, for example the number of visits."""
    import warnings

    import numpy as np
    import statsmodels.api as sm
    from scipy import stats

    rows, y, x, notes = explained(frame, target, features)
    n, k = len(y), x.shape[1] - 1
    if (y < 0).any() or (y % 1 != 0).any():
        raise UserError(f"The column `{target}` must have counts: 0, 1, 2 and so on.")
    if y.max() == 0:
        raise UserError(f"All the values of `{target}` are 0.")
    # A feature with large numbers makes the search slow, so the search uses equal scales.
    scale = x.std(ddof=0).where(lambda s: s > 0, 1.0)
    poisson = sm.GLM(y, x / scale, family=sm.families.Poisson()).fit()
    ratio = float(poisson.pearson_chi2 / poisson.df_resid)
    # The test of Cameron and Trivedi: does the variance grow faster than the mean?
    mean = poisson.mu
    extra = sm.OLS(((y - mean) ** 2 - y) / mean, mean).fit()
    over = extra.params.iloc[0] > 0 and extra.pvalues.iloc[0] / 2 < ALPHA
    if method == "auto":
        negative = bool(over)
        reason = f"The variance is {text(ratio, 3)} times the one of Poisson" + (", so Datara uses the negative binomial. With Poisson, the intervals would be too small." if negative else ", so Poisson is sufficient.")
    elif method in ("poisson", "negative_binomial"):
        negative = method == "negative_binomial"
        reason = f"You selected {'the negative binomial' if negative else 'Poisson'}."
    else:
        raise UserError(f"The method `{method}` is not known.")
    alpha = None
    if negative:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            start = np.append(poisson.params, max(1e-3, float(extra.params.iloc[0])))
            fit = sm.NegativeBinomial(y, x / scale).fit(start_params=start, disp=0, maxiter=200)
        if not fit.mle_retvals["converged"] or not np.isfinite(fit.bse).all():
            raise UserError("The negative binomial found no solution with these data. Select Poisson, or fewer features.")
        alpha = float(fit.params.iloc[-1])
        base = sm.NegativeBinomial(y, x[["const"]]).fit(disp=0, maxiter=200).llf
        p_value, aic = float(stats.chi2.sf(2 * (fit.llf - base), k)), fit.aic
    else:
        fit = poisson
        p_value, aic = float(stats.chi2.sf(poisson.null_deviance - poisson.deviance, k)), poisson.aic
    bounds = fit.conf_int().to_numpy()
    table = []
    for i, name in enumerate(x.columns[1:], start=1):
        value, low, high = (math.exp(max(-700.0, min(700.0, v / scale.iloc[i]))) for v in (fit.params.iloc[i], *bounds[i]))
        table.append([name, text(value), text(low), text(high), p_text(fit.pvalues.iloc[i])])
    gain = 1 - float(poisson.deviance / poisson.null_deviance) if poisson.null_deviance > 0 else 0.0
    zeros, expected = float((y == 0).mean()), float(np.mean((1 + alpha * mean) ** (-1 / alpha) if alpha else np.exp(-mean)))
    size = size_name(gain, 0.02, 0.13, 0.26)
    return answer(
        method="Negative binomial regression" if negative else "Poisson regression",
        reason=f"The target is a count, so it is never less than 0, and its variation grows with its mean. {reason}",
        hypothesis=f"No feature is related to `{target}`.",
        assumptions=[
            assumption("The variance of the method", negative or not over, f"The variance is {text(ratio, 3)} times the one of Poisson." + (f" The negative binomial accepts it (dispersion: {text(alpha, 3)})." if negative else "")),
            assumption("The expected number of zeros", abs(zeros - expected) < 0.05, f"{percent(zeros)} of the rows are 0, and the method expects {percent(expected)}."),
            repeated(x),
            assumption("The same time or size for each row", None, "Each row must count the events of the same time, place or number of people. The data cannot show this."),
        ],
        effect=effect_of("Part of the deviance that the features explain", gain, size),
        limits=[*blank_limit(len(frame), n), *notes, "A rate ratio of 1.2 is 20% more events for 1 more of the feature. A value below 1 is less.", NOT_A_CAUSE],
        metrics=[metric("p-value", p_value), metric("Variance against Poisson", ratio), metric("AIC", aic), metric("Mean count", y.mean()), metric("Rows", n)],
        table={"columns": ["Term", "Rate ratio", "Lower 95%", "Upper 95%", "p-value"], "rows": table},
        conclusion=verdict(p_value, f"the features change the number of `{target}`.", f"the data do not show that the features change the number of `{target}`.", size),
    )


def quantiles(frame, target: str, features: list[str], quantile: float = 0.5):
    """What changes the middle, or the high and the low values, of a number."""
    import numpy as np
    from statsmodels.regression.quantile_regression import QuantReg

    if not 0.05 <= quantile <= 0.95:
        raise UserError("The part of the rows must be from 5% to 95%.")
    rows, y, x, notes = explained(frame, target, features)
    n = len(y)
    fit = QuantReg(y, x).fit(q=quantile, max_iter=5000)
    if not np.isfinite(fit.bse).all():
        raise UserError("The regression found no solution with these data. Select fewer features.")
    bounds = fit.conf_int().to_numpy()
    terms = ["Intercept", *x.columns[1:]]
    others = [0.1, 0.25, 0.5, 0.75, 0.9]
    along = np.array([QuantReg(y, x).fit(q=q, max_iter=5000).params for q in others])
    joint = fit.f_test(np.eye(len(terms))[1:])
    p_value = number(joint.pvalue)
    low_high = [abs(along[-1, i] - along[0, i]) for i in range(1, len(terms))]
    widest = int(np.argmax(np.divide(low_high, np.maximum(fit.bse.to_numpy()[1:], 1e-12)))) + 1
    few = min(quantile, 1 - quantile) * n
    word = "median" if quantile == 0.5 else f"value above {percent(quantile)} of the rows"
    return answer(
        method=f"Quantile regression at {percent(quantile)}",
        reason=f"It explains the {word} of `{target}` and not its mean. Extreme values of the target do not change it, and it does not need even errors.",
        hypothesis=f"No feature changes the {word} of `{target}`.",
        assumptions=[
            assumption("Sufficient rows at this part", few >= 10 * (len(terms) - 1), f"{int(few)} rows are on the shorter side. The usual minimum is 10 for each feature: {10 * (len(terms) - 1)}."),
            repeated(x),
            assumption("A straight line", None, "The regression reads only straight relations."),
        ],
        effect=effect_of("Part of the error that the features remove (pseudo R²)", fit.prsquared, size_name(fit.prsquared, 0.02, 0.13, 0.26)),
        limits=[*blank_limit(len(frame), n), *notes, "The result is about the values of a group of rows. It does not follow one row.", NOT_A_CAUSE],
        metrics=[metric("Pseudo R²", fit.prsquared), metric("p-value", p_value), metric("Rows", n)],
        table={
            "columns": ["Term", "Coefficient", "Lower 95%", "Upper 95%", "Standard error", "t", "p-value"],
            "rows": [[term, *[text(v) for v in (fit.params.iloc[i], *bounds[i], fit.bse.iloc[i], fit.tvalues.iloc[i])], p_text(fit.pvalues.iloc[i])] for i, term in enumerate(terms)],
        },
        details={"columns": ["Term", *[f"At {percent(q)}" for q in others]], "rows": [[term, *[text(v) for v in along[:, i]]] for i, term in enumerate(terms)]},
        conclusion=verdict(p_value, f"the features change the {word} of `{target}`.", f"the data do not show that the features change the {word} of `{target}`.")
        + f" The coefficient of `{terms[widest]}` changes most between the low and the high values: from {text(along[0, widest])} to {text(along[-1, widest])}.",
    )


def mixed(frame, target: str, features: list[str], group: str):
    """A regression for rows that are in groups, for example the students of each school."""
    import warnings

    import numpy as np
    from scipy import stats
    from statsmodels.regression.mixed_linear_model import MixedLM

    kept = frame[frame[group].notna()]
    rows, y, x, notes = explained(kept, target, features)
    names = as_labels(kept[group]).loc[rows.index]
    sizes = names.value_counts()
    if len(sizes) < 3 or sizes.max() < 2:
        raise UserError(f"The column `{group}` needs 3 or more groups, and groups with 2 or more rows.")
    # The search uses equal scales, and the results go back to the scales of the user.
    scale, spread = x.std(ddof=0).where(lambda s: s > 0, 1.0), float(y.std(ddof=0))
    if spread == 0:
        raise UserError(f"All the values of `{target}` are equal.")
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        fit = MixedLM(y / spread, x / scale, groups=names).fit(reml=True)
    if not fit.converged or not np.isfinite(fit.bse_fe).all():
        raise UserError("The mixed model found no solution with these data. Select fewer features, or a column with more rows in each group.")
    k = x.shape[1] - 1
    between, within = float(fit.cov_re.iloc[0, 0]) * spread**2, float(fit.scale) * spread**2
    share = between / (between + within)
    beta, cov = fit.fe_params.to_numpy()[1:], fit.cov_params().to_numpy()[1 : k + 1, 1 : k + 1]
    p_value = float(stats.chi2.sf(beta @ np.linalg.solve(cov, beta), k))
    unit = spread / scale.to_numpy()
    low_high = fit.conf_int().to_numpy()[: k + 1]
    offsets = sorted(((name, float(v.iloc[0]) * spread) for name, v in fit.random_effects.items()), key=lambda item: -item[1])
    shown = offsets if len(offsets) <= 20 else [*offsets[:10], *offsets[-10:]]
    size = size_name(share, 0.05, 0.1, 0.25)
    limits = [*blank_limit(len(frame), len(y)), *notes]
    if len(offsets) > 20:
        limits.append("The table of the groups shows the 10 highest and the 10 lowest.")
    return answer(
        method="Mixed linear model with a random intercept",
        reason=f"The rows of one group of `{group}` are similar, so they are not independent. The model gives each group its own level, and the intervals are honest.",
        hypothesis=f"No feature is related to `{target}`.",
        assumptions=[
            assumption("The groups matter", share >= 0.05, f"The groups have {percent(share)} of the variation that the features do not explain. With less than 5%, a linear regression is sufficient."),
            assumption("Sufficient groups", len(sizes) >= 10, f"{len(sizes)} groups. With less than 10, the variation between the groups is not reliable."),
            repeated(x),
            assumption("The groups are a sample", None, "The groups must be some of many possible groups, and their levels must not depend on the features."),
        ],
        effect=effect_of(f"Part of the variation between the groups of {group}", share, f"{size} (intraclass correlation)"),
        limits=[*limits, "Each group has its own level, but the effect of a feature is equal in all the groups.", NOT_A_CAUSE],
        metrics=[metric("p-value", p_value), metric("Variance between groups", between), metric("Variance in the groups", within), metric("Groups", len(sizes)), metric("Rows", len(y))],
        table={
            "columns": ["Term", "Coefficient", "Lower 95%", "Upper 95%", "Standard error", "z", "p-value"],
            "rows": [
                [term, *[text(v * unit[i]) for v in (fit.fe_params.iloc[i], *low_high[i], fit.bse_fe.iloc[i])], text(fit.tvalues.iloc[i]), p_text(fit.pvalues.iloc[i])]
                for i, term in enumerate(["Intercept", *x.columns[1:]])
            ],
        },
        details={"columns": [group, "Difference from the usual group"], "rows": [[str(name), text(value)] for name, value in shown]},
        conclusion=verdict(p_value, f"the features change `{target}`, also after the level of each group.", f"the data do not show that the features change `{target}`.") + f" The groups of `{group}` have {percent(share)} of the variation that stays.",
    )


def equal_variance(frame, column: str, group: str):
    """Checks the two conditions of the usual tests: equal variances and a normal distribution."""
    import numpy as np
    from scipy import stats

    groups, limits = split(frame, column, group)
    samples = list(groups.values())
    if all(np.ptp(v) == 0 for v in samples):
        raise UserError(f"The values of `{column}` do not change in the groups.")
    result = stats.levene(*samples, center="median")
    spreads = {name: float(v.std(ddof=1)) for name, v in groups.items()}
    wide, narrow = max(spreads, key=spreads.__getitem__), min(spreads, key=spreads.__getitem__)
    ratio = spreads[wide] / spreads[narrow] if spreads[narrow] > 0 else None
    size = "similar" if ratio is not None and ratio < 1.5 else "different" if ratio is not None and ratio < 3 else "very different"
    rows = []
    for name, values in groups.items():
        found = normality(frame[as_labels(frame[group]) == name], column) if len(values) >= 8 and np.ptp(values) > 0 else None
        p = next(m["value"] for m in found["metrics"] if m["name"] == "p-value") if found else None
        rows.append([name, str(len(values)), text(spreads[name]), text(stats.skew(values), 2), p_text(p) if found else "", "Few values" if not found else "No" if p < ALPHA else "Yes"])
    return answer(
        method="Brown-Forsythe test",
        reason="It compares the distance of the values to the median of their group, so extreme values change it only a little.",
        hypothesis=f"The variance of `{column}` is equal in all the groups of `{group}`.",
        assumptions=[assumption("Independent rows", None, INDEPENDENT)],
        effect=effect_of(f"Standard deviation of {wide} divided by the one of {narrow}", ratio, size),
        limits=[*limits, "Datara does not need this check. Its comparison of the means does not use equal variances.", "With many rows, the test also finds small differences that are not important."],
        metrics=[metric("Brown-Forsythe F", result.statistic), metric("p-value", result.pvalue), metric("Rows", sum(map(len, samples)))],
        table=summary_table(groups),
        details={"columns": ["Group", "Rows", "Standard deviation", "Skewness", "p-value of normality", "Can be normal"], "rows": rows},
        conclusion=verdict(result.pvalue, f"the variances are different. {wide} varies most.", "the data do not show different variances."),
    )


def difference_in_differences(frame, value: str, treated: str, after: str, unit: str | None = None, date: str | None = None):
    """Compares the change of a group that got something with the change of a group that did not."""
    import numpy as np
    import pandas as pd
    import statsmodels.api as sm

    flag_group, yes, no = two_values(frame[treated], treated, None)
    flag_time, later, before = two_values(frame[after], after, None)
    rows = pd.DataFrame({"y": as_numbers(frame, value), "g": flag_group.where(frame[treated].notna()), "t": flag_time.where(frame[after].notna())})
    if unit:
        rows["unit"] = as_labels(frame[unit])
    if date:
        rows["date"] = pd.to_datetime(frame[date], errors="coerce")
    rows = rows.dropna()
    cells = rows.groupby(["g", "t"])["y"].agg(["size", "mean"])
    if len(cells) < 4 or cells["size"].min() < 2:
        raise UserError("The question needs 2 or more rows in each combination: the two groups, before and after.")
    x = pd.DataFrame({"const": 1.0, "g": rows["g"], "t": rows["t"], "both": rows["g"] * rows["t"]})
    groups = pd.factorize(rows["unit"])[0] if unit else None
    clusters = rows["unit"].nunique() if unit else 0
    if unit and clusters < 5:
        raise UserError(f"The column `{unit}` has {clusters} units. The errors need 5 or more.")
    fit = sm.OLS(rows["y"], x).fit(cov_type="cluster", cov_kwds={"groups": groups}, use_t=True) if unit else sm.OLS(rows["y"], x).fit(cov_type="HC1", use_t=True)
    effect, p_value = float(fit.params["both"]), float(fit.pvalues["both"])
    low, high = fit.conf_int().loc["both"]
    means = {key: float(cells.loc[key, "mean"]) for key in cells.index}
    parallel: tuple[bool | None, str] = (None, "The change of the two groups must be equal without the action. Without the dates, the data cannot show how the groups changed before it.")
    if date:
        early = rows[rows["t"] == 0]
        days = (early["date"] - early["date"].min()).dt.total_seconds() / 86400
        if days.nunique() >= 3:
            time = days / max(1.0, float(days.std()))
            line = sm.OLS(early["y"], pd.DataFrame({"const": 1.0, "g": early["g"], "time": time, "both": early["g"] * time})).fit(cov_type="HC1")
            p = float(line.pvalues["both"])
            parallel = (p >= ALPHA, f"p-value of different trends before the action: {p_text(p)}. " + ("The data do not show different trends. That is not a proof." if p >= ALPHA else "The groups already changed in a different way before, so the result is not the effect of the action."))
        else:
            parallel = (None, "There are less than 3 dates before the action, so the data cannot show the trends.")
    spread = float(np.sqrt(fit.ssr / fit.df_resid))
    size = size_name(effect / spread if spread else 0.0, 0.2, 0.5, 0.8)
    row = lambda name, g: [name, text(means[g, 0.0]), text(means[g, 1.0]), text(means[g, 1.0] - means[g, 0.0]), str(int(cells.loc[g]["size"].sum()))]  # noqa: E731
    return answer(
        method="Difference in differences",
        reason=f"It takes the change of the group without the action away from the change of `{yes}`. So a difference that always existed, and a change of all, do not count."
        + (f" The errors join the rows of each `{unit}`." if unit else " The errors are robust (HC1)."),
        hypothesis=f"The change of `{value}` is equal in the two groups of `{treated}`.",
        assumptions=[
            assumption("Parallel trends", *parallel),
            assumption("No other event", None, "Nothing else changed only one of the groups at the same time. The data cannot show this."),
            assumption("One group does not change the other", None, "The action must not have an effect on the group without it. The data cannot show this."),
            assumption("Rows of the same object", True if unit else None, f"{clusters} units of `{unit}`." if unit else "If an object has more than one row, select its column. Without it, the interval is too small."),
        ],
        effect=effect_of(f"Change of {yes} minus change of {no}", effect, f"{size} for the variation of the rows", low, high),
        limits=[
            *blank_limit(len(frame), len(rows)),
            f"`{yes}` in `{treated}` is the group with the action, and `{later}` in `{after}` is the time after it.",
            "The result is the effect of the action only if the trends are parallel. The data cannot prove that.",
        ],
        metrics=[metric("Estimated effect", effect), metric("p-value", p_value), metric("Rows", len(rows))],
        table={"columns": ["Group", f"Mean, {before}", f"Mean, {later}", "Change", "Rows"], "rows": [row(yes, 1.0), row(no, 0.0)]},
        conclusion=verdict(p_value, f"`{value}` changed {text(abs(effect))} {'more' if effect > 0 else 'less'} in {yes} than in {no}.", "the data do not show a different change in the two groups.")
        + " It is the effect of the action only if the two groups had parallel trends.",
    )


def treatment(frame, treated: str, outcome: str, features: list[str], method: str = "auto"):
    """The mean effect of an action that was not random, after an adjustment for the columns that the user knows."""
    import numpy as np
    import statsmodels.api as sm
    from pandas.api import types
    from scipy import stats
    from statsmodels.tools.sm_exceptions import PerfectSeparationError

    if method not in ("auto", "weights", "doubly_robust"):
        raise UserError(f"The method `{method}` is not known.")
    rows = complete(frame, treated, [*features])
    rows = rows.assign(**{"outcome value": frame.loc[rows.index, outcome]}).dropna()
    t, yes, no = two_values(rows[treated], treated, None)
    if types.is_numeric_dtype(rows["outcome value"]) and not types.is_bool_dtype(rows["outcome value"]):
        y, what = as_numbers(rows, "outcome value"), f"mean of `{outcome}`"
    else:
        y, good, _ = two_values(rows["outcome value"], outcome, None)
        what = f"rate of `{good}` in `{outcome}`"
    x, notes = design(rows[features], features)
    if min(t.sum(), (1 - t).sum()) < 10 + x.shape[1]:
        raise UserError(f"Each group of `{treated}` needs {10 + x.shape[1]} or more rows.")
    scaled = sm.add_constant((x - x.mean()) / x.std(ddof=0), has_constant="add")
    if np.linalg.matrix_rank(scaled.to_numpy()) < scaled.shape[1]:
        raise UserError("Two or more features are linear combinations of each other.")
    try:
        chance = sm.Logit(t, scaled).fit(disp=0, maxiter=200)
    except (PerfectSeparationError, np.linalg.LinAlgError) as error:
        raise UserError(f"The features tell exactly who is in `{yes}`, so no rows are similar and a comparison is not possible.") from error
    p = np.asarray(chance.predict(scaled))
    if not chance.mle_retvals["converged"] or ((p < 1e-6) | (p > 1 - 1e-6)).any():
        raise UserError(f"The features tell exactly who is in `{yes}`, so no rows are similar and a comparison is not possible.")
    # A row with a very small chance would have a very large weight.
    p = np.clip(p, 0.01, 0.99)
    d, v = t.to_numpy(), y.to_numpy()
    extreme = float(((p < 0.05) | (p > 0.95)).mean())
    ones, zeros = d / p, (1 - d) / (1 - p)
    doubly = method != "weights"
    if doubly:
        # Two regressions of the outcome correct the weights. The result is correct if one of the two parts is correct.
        with_it, without = (np.asarray(sm.OLS(v[d == g], scaled.to_numpy()[d == g]).fit().predict(scaled.to_numpy())) for g in (1, 0))
        parts = with_it - without + ones * (v - with_it) - zeros * (v - without)
        effect = float(parts.mean())
        influence = parts - effect
    else:
        high, low_mean = (ones * v).sum() / ones.sum(), (zeros * v).sum() / zeros.sum()
        effect = float(high - low_mean)
        influence = ones * (v - high) - zeros * (v - low_mean)
        # The weights come from the same rows, and that makes the error smaller.
        scores = scaled.to_numpy() * (d - p)[:, None]
        influence = influence - scores @ np.linalg.lstsq(scores, influence, rcond=None)[0]
    n = len(v)
    error = float(np.sqrt((influence**2).sum()) / n)
    z = effect / error if error > 0 else math.inf
    p_value = float(2 * stats.norm.sf(abs(z)))
    weights = ones + zeros
    balance, worst_before, worst_after = [], 0.0, 0.0
    for name in x.columns:
        c = x[name].to_numpy()
        spread = math.sqrt((c[d == 1].var(ddof=1) + c[d == 0].var(ddof=1)) / 2) or 1.0
        old = (c[d == 1].mean() - c[d == 0].mean()) / spread
        new = (np.average(c[d == 1], weights=weights[d == 1]) - np.average(c[d == 0], weights=weights[d == 0])) / spread
        worst_before, worst_after = max(worst_before, abs(old)), max(worst_after, abs(new))
        balance.append([name, text(c[d == 1].mean()), text(c[d == 0].mean()), text(old, 2), text(new, 2), "Yes" if abs(new) < 0.1 else "No"])
    raw = float(v[d == 1].mean() - v[d == 0].mean())
    size = size_name(effect / (v.std(ddof=1) or 1.0), 0.2, 0.5, 0.8)
    if method == "auto":
        reason = "Datara recommends this method, because its result is correct if one of its two parts is correct: the weights or the regression."
    else:
        reason = "You selected the weights and the regression together." if doubly else "You selected only the weights."
    return answer(
        method="Propensity weights with a regression (AIPW)" if doubly else "Propensity weights (IPW)",
        reason=f"The groups were not random. The weights make the groups similar in the features, and then the comparison is fair for them. {reason}",
        hypothesis=f"With equal features, `{treated}` does not change the {what}.",
        assumptions=[
            assumption("No hidden cause", None, "The features must have each thing that changes both the action and the result. The data cannot show this."),
            assumption("Similar rows in the two groups", extreme < 0.05, f"{percent(extreme)} of the rows have a chance of less than 5% or more than 95% of the action."),
            assumption("The groups are balanced after the weights", worst_after < 0.1, f"The largest standard difference goes from {text(worst_before, 2)} to {text(worst_after, 2)}. The usual maximum is 0.1."),
            assumption("The features are from before the action", None, "A feature that the action changes hides a part of the effect. The data cannot show this."),
        ],
        effect=effect_of(f"{yes} minus {no}, {what.replace('`', '')}", effect, size, effect - 1.959964 * error, effect + 1.959964 * error),
        limits=[
            *blank_limit(len(frame), n),
            *notes,
            f"Without the adjustment, the difference is {text(raw)}.",
            "This is not an experiment. A cause that is not in the features can explain the result.",
        ],
        metrics=[metric("Estimated effect", effect), metric("p-value", p_value), metric("Difference without the adjustment", raw), metric("Rows", n)],
        table={"columns": ["Feature", f"Mean, {yes}", f"Mean, {no}", "Standard difference before", "Standard difference after", "Balanced"], "rows": balance},
        conclusion=verdict(p_value, f"with similar features, the {what} is {text(abs(effect))} {'higher' if effect > 0 else 'lower'} in {yes}.", f"with similar features, the data do not show a difference in the {what}.", size)
        + " It is an effect only if no hidden cause exists.",
    )


# The customers and their orders.


def as_dates(frame, column: str):
    import pandas as pd

    try:
        found = pd.to_datetime(frame[column])
        return found.dt.tz_localize(None) if found.dt.tz is not None else found
    except (ValueError, TypeError, AttributeError) as error:
        raise UserError(f"The column `{column}` does not contain dates.") from error


SEGMENTS = {
    "Best customers": "They bought a short time ago, many times. Keep them, and ask them what they like.",
    "Loyal": "They buy many times. Offer them a better product.",
    "New": "They bought a short time ago, one or a few times. Help them to buy again.",
    "At risk": "They bought many times, but not in the last time. Contact them now.",
    "Lost": "They bought a few times, and a long time ago. Do not spend much on them.",
    "Regular": "They are in the middle. A reminder can make them buy more.",
}


def segment_of(recency: int, frequency: int) -> str:
    if recency >= 4 and frequency >= 4:
        return "Best customers"
    if recency >= 3 and frequency >= 3:
        return "Loyal"
    if recency >= 4:
        return "New"
    if recency <= 2 and frequency >= 3:
        return "At risk"
    return "Lost" if recency <= 2 and frequency <= 2 else "Regular"


def rfm(frame, customer: str, date: str, amount: str):
    """The segments of the customers: when they bought, how many times and how much."""
    import numpy as np
    import pandas as pd

    rows = pd.DataFrame({"customer": as_labels(frame[customer]), "date": as_dates(frame, date), "amount": as_numbers(frame, amount)}).dropna()
    people = rows.groupby("customer").agg(last=("date", "max"), orders=("date", "size"), total=("amount", "sum"))
    n = len(people)
    if n < 10:
        raise UserError(f"The question needs 10 or more customers. The column `{customer}` has {n}.")
    end = rows["date"].max()
    people["days"] = (end - people["last"]).dt.total_seconds() / 86400
    # Equal values get an equal score, and 5 is the best fifth.
    fifth = lambda values: np.ceil(values.rank(pct=True, method="average") * 5).clip(1, 5).astype(int)  # noqa: E731
    people["r"], people["f"], people["m"] = 6 - fifth(people["days"]), fifth(people["orders"]), fifth(people["total"])
    people["segment"] = [segment_of(r, f) for r, f in zip(people["r"], people["f"])]
    whole = float(people["total"].sum())
    table = []
    for name, what in SEGMENTS.items():
        part = people[people["segment"] == name]
        if len(part):
            share = part["total"].sum() / whole if whole > 0 else 0.0
            table.append([name, str(len(part)), percent(len(part) / n), percent(share), text(part["days"].median(), 6), text(part["orders"].mean()), text(part["total"].mean(), 6), what])
    table.sort(key=lambda row: -float(row[3].rstrip("%")))
    best = people.sort_values("total", ascending=False)
    fifth_size = max(1, round(n * 0.2))
    top = float(best["total"].iloc[:fifth_size].sum() / whole) if whole > 0 else None
    once = float((people["orders"] == 1).mean())
    risk = people[people["segment"] == "At risk"]
    return answer(
        method="RFM segments",
        reason="It gives each customer a score from 1 to 5 for the last order, the number of orders and the amount. The first two scores make the segments.",
        assumptions=[
            assumption("One row for each order", None, "If an order has a row for each product, the number of orders is too high. Group the rows of each order first."),
            assumption("The customers buy again", once < 0.7, f"{percent(once)} of the customers bought one time. With many of them, the number of orders tells little."),
        ],
        effect=effect_of("Part of the amount from the 20% of the customers with most", top, "concentrated" if (top or 0) > 0.5 else "not concentrated") if top is not None else None,
        limits=[*blank_limit(len(frame), len(rows)), f"The scores compare the customers of this table on {end:%Y-%m-%d}. With other customers, the same person can have another score.", "The segments describe the past. They do not tell which action works: test it with an experiment."],
        metrics=[metric("Customers", n), metric("Orders", len(rows)), metric("Total amount", whole), metric("Customers with one order", once)],
        table={"columns": ["Segment", "Customers", "Part of the customers", "Part of the amount", "Median days from the last order", "Mean orders", "Mean amount", "What to do"], "rows": table},
        details={
            "columns": [customer, "Segment", "Days from the last order", "Orders", "Amount", "Scores (R, F, M)"],
            "rows": [[str(name), row.segment, text(row.days, 6), str(row.orders), text(row.total, 8), f"{row.r}, {row.f}, {row.m}"] for name, row in zip(best.index[:20], best.head(20).itertuples())],
        },
        conclusion=f"{table[0][0]} have {table[0][3]} of the amount and are {table[0][2]} of the customers."
        + (f" {len(risk)} customers with many orders stopped: they had {total_text(risk['total'].sum())} in total." if len(risk) else ""),
    )


def cohorts(frame, customer: str, date: str, period: str = "month"):
    """The part of the customers of each start period that comes back."""
    import pandas as pd

    freq = {"week": "W-SUN", "month": "M", "quarter": "Q"}.get(period)
    if freq is None:
        raise UserError(f"The period `{period}` is not known.")
    rows = pd.DataFrame({"customer": as_labels(frame[customer]), "date": as_dates(frame, date)}).dropna()
    if rows.empty:
        raise UserError("No row has a customer and a date.")
    rows["period"] = rows["date"].dt.to_period(freq)
    rows["start"] = rows.groupby("customer")["period"].transform("min")
    # The number of a period grows by 1 in each period.
    rows["age"] = rows["period"].astype("int64") - rows["start"].astype("int64")
    last = rows["period"].max()
    counts = rows.groupby(["start", "age"])["customer"].nunique().unstack(fill_value=0)
    limits = blank_limit(len(frame), len(rows))
    if len(counts) < 2:
        raise UserError(f"All the customers start in the same {period}. Select a shorter period.")
    if len(counts) > 24:
        limits.append(f"The table has the last 24 of {len(counts)} groups.")
        counts = counts.iloc[-24:]
    ages = range(1, min(12, int((last - counts.index[0]).n)) + 1)
    sizes = counts[0]
    table, kept, base = [], dict.fromkeys(ages, 0), dict.fromkeys(ages, 0)
    for start in counts.index:
        cells = []
        for age in ages:
            if (last - start).n < age:
                cells.append("")
                continue
            back = int(counts.loc[start].get(age, 0))
            kept[age], base[age] = kept[age] + back, base[age] + int(sizes[start])
            cells.append(f"{back / sizes[start] * 100:.1f}%")
        table.append([f"{start.start_time:%Y-%m-%d}" if period == "week" else str(start), str(int(sizes[start])), *cells])
    mean = {age: kept[age] / base[age] for age in ages if base[age]}
    first = mean[1]
    half = len(counts) // 2
    whole = [start for start in counts.index if (last - start).n >= 1]
    early, late = whole[: len(whole) // 2], whole[len(whole) // 2 :]
    rate = lambda starts: sum(int(counts.loc[s].get(1, 0)) for s in starts) / max(1, sum(int(sizes[s]) for s in starts))  # noqa: E731
    change = rate(late) - rate(early) if early and half else None
    return answer(
        method="Cohort retention",
        reason=f"It groups the customers by the {period} of their first order. So a group of new customers does not hide that the old ones left.",
        assumptions=[
            assumption("The history has the first order", None, f"A customer from before {rows['date'].min():%Y-%m-%d} looks new in the first group."),
            assumption(f"The last {period} is complete", None, f"The last date is {rows['date'].max():%Y-%m-%d}. If the {period} is not complete, its numbers are too low."),
            assumption("Sufficient customers in each group", bool(sizes.min() >= 30), f"The smallest group has {int(sizes.min())} customers. With less than 30, the percent changes much by chance."),
        ],
        effect=effect_of("Change of the first return, between the first and the second half of the groups", change, f"{change * 100:+.1f} points") if change is not None else None,
        limits=[*limits, f"A customer comes back if they have an order in that {period}. A customer who buys less often looks lost.", NOT_A_CAUSE],
        metrics=[metric("Customers", rows["customer"].nunique()), metric("Groups", len(counts)), *[metric(f"Return after {age} {period}{'s' if age > 1 else ''}", mean[age]) for age in (1, 3, 6, 12) if age in mean]],
        table={"columns": ["First order", "Customers", *[f"{period.capitalize()} {age}" for age in ages]], "rows": table},
        conclusion=f"{percent(first)} of the customers come back in the next {period}."
        + (f" After {max(mean)} {period}s, {percent(mean[max(mean)])} buy." if len(mean) > 1 else "")
        + (f" The newer groups come back {'more' if change > 0 else 'less'}: {change * 100:+.1f} points in the first {period}." if change is not None and abs(change) >= 0.01 else ""),
    )


def rules(frame, order: str, item: str, support: float = 0.01):
    """The items that are together in an order more than by chance."""
    from collections import Counter
    from itertools import combinations

    import numpy as np
    import pandas as pd
    from scipy import stats

    if not 0.0005 <= support <= 0.5:
        raise UserError("The minimum part of the orders must be from 0.05% to 50%.")
    rows = pd.DataFrame({"order": as_labels(frame[order]), "item": as_labels(frame[item])}).dropna().drop_duplicates()
    baskets = rows["order"].nunique()
    if baskets < 20:
        raise UserError(f"The question needs 20 or more orders. The column `{order}` has {baskets}.")
    limits = blank_limit(len(frame), int(frame[[order, item]].notna().all(axis=1).sum()))
    if baskets > MAX_BASKETS:
        chosen = pd.Series(rows["order"].unique()).sample(MAX_BASKETS, random_state=0)
        rows, limits = rows[rows["order"].isin(chosen)], [*limits, f"Datara used a random sample of {MAX_BASKETS:,} of the {baskets:,} orders."]
        baskets = MAX_BASKETS
    least = max(2, math.ceil(support * baskets))
    single = rows["item"].value_counts()
    frequent = single[single >= least]
    if len(frequent) > MAX_ITEMS:
        limits.append(f"Datara used the {MAX_ITEMS} items with the most orders.")
        frequent = frequent[:MAX_ITEMS]
    rows = rows[rows["item"].isin(frequent.index)]
    # A set is frequent only if each smaller set in it is frequent. So the sets of 3 come only from frequent pairs.
    found: dict[tuple[str, ...], int] = {(name,): int(count) for name, count in frequent.items()}
    sets = [sorted(part) for part in rows.groupby("order")["item"].agg(list) if len(part) > 1]
    for size in (2, 3):
        counts: Counter[tuple[str, ...]] = Counter()
        for basket in sets:
            if size == 3:
                # A very large order would make millions of sets.
                basket = basket[:60]
            counts.update(c for c in combinations(basket, size) if size == 2 or all(pair in found for pair in combinations(c, 2)))
        found |= {c: count for c, count in counts.items() if count >= least}
    lines = []
    for whole, both in found.items():
        for result in whole if len(whole) > 1 else ():
            cause = tuple(name for name in whole if name != result)
            a, b = found[cause], found[(result,)]
            lines.append((both / a / (b / baskets), both / a, both, cause, result, a, b))
    joined = np.mean([len(s) for s in rows.groupby("order")["item"].agg(list)]) if len(rows) else 0.0
    if not lines:
        raise UserError(f"No pair of items is in {least} or more orders. Use a smaller minimum part of the orders.")
    # The chance to see as many orders together if the items had no relation, with the correction of Bonferroni.
    useful = []
    for lift, confidence, both, cause, result, a, b in lines:
        p = min(1.0, float(stats.hypergeom.sf(both - 1, baskets, a, b)) * len(lines))
        if lift > 1 and p < ALPHA:
            useful.append((lift, confidence, both, cause, result, p))
    useful.sort(key=lambda r: (-r[0], -r[1], r[3], r[4]))
    if len(useful) > MAX_RULES:
        limits.append(f"The table shows the {MAX_RULES} rules with the highest lift, of {len(useful)}.")
    top = useful[0] if useful else None
    size = "" if not top else "weak" if top[0] < 1.2 else "medium" if top[0] < 2 else "strong"
    return answer(
        method="Association rules (Apriori)",
        reason=f"It looks at the sets of 2 and 3 items that are in {percent(support) if support >= 0.01 else f'{support * 100:.2f}%'} or more of the orders, and compares them with chance.",
        hypothesis="The items of an order have no relation.",
        assumptions=[
            assumption("One order has more than one item", bool(joined >= 1.5), f"Mean number of frequent items in an order: {text(joined, 3)}."),
            assumption("Independent orders", None, "Many orders of one customer repeat the same taste. The data cannot show this."),
        ],
        effect=effect_of(f"Lift of {' and '.join(top[3])} with {top[4]}", top[0], f"{size} (1 is chance)") if top else None,
        limits=[*limits, "The lift tells that the items go together. It does not tell that one makes the customer buy the other.", "Test an offer with an experiment before you use it for all."],
        metrics=[metric("Orders", baskets), metric("Items", len(single)), metric("Frequent sets", sum(len(c) > 1 for c in found)), metric("Rules", len(useful))],
        table={
            "columns": ["If the order has", "It also has", "Orders with both", "Part of all orders", "Part of the orders with the first", "Lift", "p-value"],
            "rows": [[" + ".join(cause), result, str(both), f"{both / baskets * 100:.2f}%", percent(confidence), text(lift, 3), p_text(p)] for lift, confidence, both, cause, result, p in useful[:MAX_RULES]],
        },
        conclusion=f"An order with {' and '.join(top[3])} has {top[4]} {text(top[0], 3)} times more often than the other orders do by chance ({percent(top[1])} of them)."
        if top
        else "No items go together more than by chance.",
    )
