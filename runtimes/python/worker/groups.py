"""The models without a target: segments and unusual rows (stages 19 and 31)."""

from __future__ import annotations

from typing import Any

from catalog import CATALOG, name_of, written
from common import UserError, metric, percent, text
from models import COMPARE_ROWS, NO_SEGMENT, SEED, TRAIN_ROWS, choose_columns, form_inputs, is_number, model_input, save_model

# The numbers of segments that Datara tries.
MOST_SEGMENTS = 8
MAX_SEGMENTS = 20
# HDBSCAN has no number of segments, so Datara tries these smallest segments, as a part of the rows.
SMALLEST_SEGMENTS = (0.01, 0.02, 0.05, 0.1)
UNUSUAL_PERCENT = 1.0


def table_input(frame, features: list[str]):
    """The columns and their preparation for the models without a target."""
    from sklearn.compose import ColumnTransformer
    from sklearn.impute import SimpleImputer
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import OneHotEncoder, PowerTransformer

    if len(frame) < 20:
        raise UserError("Datara needs 20 or more rows.")
    dates = [name for name in features if frame[name].dtype.kind == "M"]
    plan, notes = choose_columns(frame, [name for name in features if name not in dates])
    notes += [f"Datara does not use the date `{name}` here." for name in dates]
    prepare = ColumnTransformer(
        [
            # Some very large values must not decide the result.
            ("numbers", make_pipeline(SimpleImputer(strategy="median", keep_empty_features=True), PowerTransformer()), plan["numbers"]),
            ("texts", OneHotEncoder(max_categories=10, handle_unknown="infrequent_if_exist", sparse_output=False), plan["texts"]),
        ]
    )
    return plan, notes, prepare, model_input(frame, plan)


def differences(x, part, most: int) -> str:
    """Tells what is special in a group of rows: `part` compared with all rows `x`."""
    found = []
    for name in x.columns:
        if is_number(x[name]):
            usual, here, spread = x[name].mean(), part[name].mean(), x[name].std()
            if spread > 0 and here == here:
                size = abs(here - usual) / spread
                found.append((size, f"{'high' if here > usual else 'low'} `{name}` ({text(here)}, all rows {text(usual)})"))
        else:
            share = part[name].value_counts(normalize=True)
            usual = x[name].value_counts(normalize=True)
            value = (share - usual.reindex(share.index)).idxmax()
            found.append(((share[value] - usual[value]) * 2, f"`{name}` is {value} in {percent(share[value])} (all rows {percent(usual[value])})"))
    found = sorted((f for f in found if f[0] >= 0.3), key=lambda f: -f[0])[:most]
    return "; ".join(t for _, t in found) or "Near the mean of all rows"


def segments(parameters: dict[str, Any], frame, features: list[str], hand: dict[str, dict[str, Any]]):
    import numpy as np
    from sklearn.metrics import silhouette_score
    from sklearn.pipeline import Pipeline

    algorithm = "kmeans" if parameters["algorithm"] == "auto" else parameters["algorithm"]
    settings, wanted = hand.get(algorithm, {}), parameters.get("clusters")
    if wanted is not None and algorithm == "hdbscan":
        raise UserError("HDBSCAN finds the number of segments. Leave the number blank, or select another method.")
    if wanted is not None and not 2 <= wanted <= MAX_SEGMENTS:
        raise UserError(f"The number of segments must be from 2 to {MAX_SEGMENTS}.")
    plan, notes, prepare, x = table_input(frame, features)
    most = CATALOG[algorithm].get("max_rows", COMPARE_ROWS)
    sample = x.sample(min(len(x), most), random_state=SEED)
    if len(x) > len(sample):
        notes.append(f"{name_of(algorithm)} learned from {len(sample):,} of the {len(x):,} rows, at random. The other rows got the segment of the most similar rows.")
    data = prepare.fit_transform(sample)
    candidates, models = [], {}
    for name, model, labels in divisions(algorithm, data, settings, max(MOST_SEGMENTS, wanted or 0)):
        inside = labels >= 0
        if len(np.unique(labels[inside])) < 2:
            continue
        rows = data[inside]
        # The rows without a segment lower the score. If not, a method could leave out all the difficult rows.
        score = silhouette_score(rows, labels[inside], sample_size=min(len(rows), 3_000), random_state=SEED) * inside.mean()
        models[name] = model
        candidates.append({"algorithm": name, "score": float(score), "spread": None, "seconds": None, "chosen": False})
    if not candidates:
        raise UserError("HDBSCAN found no groups of near rows. Select K-means, or a smaller segment." if algorithm == "hdbscan" else "The rows are almost equal, so there are no segments.")
    highest = max(candidates, key=lambda c: c["score"])
    best = next((c for c in candidates if c["algorithm"] == f"{wanted} segments"), None) if wanted else highest
    if best is None:
        raise UserError(f"The rows do not have sufficient differences for {wanted} segments.")
    best["chosen"] = True
    model = models[best["algorithm"]]
    labels = model.predict(prepare.transform(x))
    sizes = np.bincount(labels[labels >= 0])
    order = [int(i) for i in np.argsort(-sizes) if sizes[i] > 0]
    rows = []
    for position, label in enumerate(order, 1):
        part = x[labels == label]
        rows.append([f"Segment {position}", str(len(part)), percent(len(part) / len(x)), differences(x, part, 3)])
    away = int((labels < 0).sum())
    if away:
        rows.append([NO_SEGMENT, str(away), percent(away / len(x)), differences(x, x[labels < 0], 3)])
    level = "good" if best["score"] >= 0.5 else "fair" if best["score"] >= 0.25 else "weak"
    save_model(parameters, {"pipeline": Pipeline([("prepare", prepare), ("model", model)]), "features": [*plan["texts"], *plan["numbers"]],
                            "plan": plan, "task": "segments", "target": None, "order": order})
    findings = []
    if best is not highest:
        findings.append(f"You selected {wanted} segments, with a separation of {text(best['score'], 3)}. The best separation is {text(highest['score'], 3)}, with {highest['algorithm']}.")
    elif len(candidates) > 1:
        second = max((c for c in candidates if c is not best), key=lambda c: c["score"])
        findings.append(f"The best separation is {text(best['score'], 3)}, with {best['algorithm']}. The second one is {text(second['score'], 3)}, with {second['algorithm']}.")
    findings.append("A segment is a way to describe the rows. It does not prove that the group exists, and other columns give other segments.")
    return {
        "metrics": [metric("Segments", len(order)), metric("Separation (from -1 to 1)", best["score"]), metric("Rows", len(x)), *([metric("Rows without a segment", away)] if algorithm == "hdbscan" else [])],
        "table": {"columns": ["Segment", "Rows", "Share", "What is different"], "rows": rows},
        "conclusion": f"Datara {'divided the rows into' if wanted else 'found'} {len(order)} segments. "
        + {
            "good": "They are clearly different.",
            "fair": "They are different, but some rows are between two segments.",
            "weak": "The rows change without clear limits, so the segments are only a way to divide them.",
        }[level]
        + (f" {percent(away / len(x))} of the rows are in no segment, because they are far from the others." if away else ""),
        "report": {"algorithm": algorithm, "level": level, "score_name": "Separation", "candidates": candidates, "notes": notes,
                   "confusion": None, "positive": None, "points": [], "inputs": form_inputs(frame, plan),
                   "settings": settings_text(algorithm, settings, [["segments", str(wanted)]] if wanted else []), "findings": findings},
    }


def divisions(algorithm: str, data, settings: dict[str, Any], most: int):
    """Gives the name, the model and the segment of each row, for each division that the method tries. No segment is -1."""
    import numpy as np
    from scipy.cluster.hierarchy import fcluster, linkage
    from sklearn.cluster import HDBSCAN, KMeans
    from sklearn.mixture import GaussianMixture

    from estimators import Nearest

    if algorithm == "hdbscan":
        sizes = {settings["min_cluster_size"]} if "min_cluster_size" in settings else {max(5, round(len(data) * share)) for share in SMALLEST_SEGMENTS}
        for size in sorted(s for s in sizes if s <= len(data)):
            labels = HDBSCAN(min_cluster_size=size, min_samples=min(settings.get("min_samples", size), len(data)), copy=True).fit(data).labels_
            if (labels >= 0).any():
                yield f"{labels.max() + 1} segments of {size} rows or more", Nearest(noise=True).fit(data, labels), labels
        return
    # One tree has the divisions for all the numbers of segments.
    tree = linkage(data, settings.get("linkage", "ward")) if algorithm == "hierarchical" else None
    different = len(np.unique(data, axis=0))
    for count in range(2, most + 1):
        if different <= count:
            break
        if tree is not None:
            labels = fcluster(tree, count, "maxclust") - 1
            model = Nearest().fit(data, labels)
        elif algorithm == "gaussian_mixture":
            model = GaussianMixture(count, covariance_type=settings.get("covariance_type", "full"), n_init=2, random_state=SEED).fit(data)
            labels = model.predict(data)
        else:
            model = KMeans(count, n_init=5, random_state=SEED).fit(data)
            labels = model.labels_
        yield f"{count} segments", model, labels


def settings_text(algorithm: str, settings: dict[str, Any], more: list[list[str]]) -> list[list[str]]:
    import sklearn

    return [*([name, value] for name, value in written(algorithm, settings).items()), *more, ["random_state", str(SEED)], ["scikit-learn", sklearn.__version__]]


def detector(algorithm: str, settings: dict[str, Any], share: float):
    from sklearn.ensemble import IsolationForest
    from sklearn.neighbors import LocalOutlierFactor
    from sklearn.svm import OneClassSVM

    if algorithm == "outlier_factor":
        return LocalOutlierFactor(**{"n_neighbors": 20, **settings}, contamination=share, novelty=True, n_jobs=-1)
    if algorithm == "one_class_svm":
        return OneClassSVM(nu=share, **settings)
    return IsolationForest(contamination=share, random_state=SEED, n_jobs=-1, **settings)


def anomalies(parameters: dict[str, Any], frame, features: list[str], hand: dict[str, dict[str, Any]]):
    import numpy as np
    from sklearn.pipeline import Pipeline

    algorithm = "isolation_forest" if parameters["algorithm"] == "auto" else parameters["algorithm"]
    settings, share = hand.get(algorithm, {}), float(parameters.get("unusual_percent") or UNUSUAL_PERCENT) / 100
    if not 0.001 <= share <= 0.5:
        raise UserError("The part of unusual rows must be from 0.1% to 50%.")
    plan, notes, prepare, x = table_input(frame, features)
    learned = x.sample(min(len(x), CATALOG[algorithm].get("max_rows", TRAIN_ROWS)), random_state=SEED)
    if len(x) > len(learned):
        notes.append(f"{name_of(algorithm)} learned from {len(learned):,} of the {len(x):,} rows, at random. It gives a score to all of them.")
    model = Pipeline([("prepare", prepare), ("model", detector(algorithm, settings, share))])
    model.fit(learned)
    score = -model.score_samples(x)
    # The limit of the other methods is not the part of the rows that the user selected.
    limit = -model["model"].offset_ if algorithm == "isolation_forest" else float(np.quantile(score, 1 - share))
    # `predict` would calculate all scores again.
    unusual = np.flatnonzero(score > limit)
    top = unusual[np.argsort(-score[unusual], kind="stable")][:20]
    middle, width = x[plan["numbers"]].median(), x[plan["numbers"]].quantile(0.75) - x[plan["numbers"]].quantile(0.25)
    shares = {name: x[name].value_counts(normalize=True) for name in plan["texts"]}
    rows = []
    for i in top:
        row, reasons = x.iloc[i], []
        for name in plan["numbers"]:
            if width[name] > 0 and abs(row[name] - middle[name]) > 1.5 * width[name]:
                reasons.append((abs(row[name] - middle[name]) / width[name], f"`{name}` is {text(row[name])} (usual {text(middle[name])})"))
        for name in plan["texts"]:
            equal = shares[name][row[name]]
            if equal < 0.02:
                reasons.append((0.1 / equal, f"`{name}` is {row[name]}, as in {percent(equal)} of the rows"))
        reasons.sort(key=lambda r: -r[0])
        rows.append([str(i + 1), "; ".join(t for _, t in reasons[:3]) or "The combination of its values is unusual", text(score[i], 3)])
    save_model(parameters, {"pipeline": model, "features": [*plan["texts"], *plan["numbers"]], "plan": plan, "task": "anomalies", "target": None, "limit": limit})
    return {
        "metrics": [metric("Unusual rows", len(unusual)), metric("Rows", len(x))],
        "table": {"columns": ["Row", "Why it is unusual", "Score"], "rows": rows},
        "conclusion": f"These are the {len(unusual)} rows that differ the most from the others, about {text(share * 100, 3)} of 100. "
        "An unusual row can be a mistake, a fraud or a good client. Look at it before you remove it.",
        "report": {"algorithm": algorithm, "level": None, "score_name": "", "candidates": [], "notes": notes,
                   "confusion": None, "positive": None, "points": [], "inputs": form_inputs(frame, plan),
                   "settings": settings_text(algorithm, settings, [["unusual percent", text(share * 100)]] if parameters.get("unusual_percent") else []),
                   "findings": [f"You decide how many rows are unusual: {text(share * 100, 3)}% of them. The method always finds that part, also when all the rows are correct."]},
    }


