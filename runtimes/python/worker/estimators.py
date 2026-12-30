"""The models that scikit-learn does not have (stages 24 and 31). A model file names these classes, so do not rename them."""

from __future__ import annotations

import numpy as np
from sklearn.base import BaseEstimator, ClassifierMixin, RegressorMixin
from sklearn.impute import KNNImputer
from sklearn.neighbors import NearestNeighbors


class Blend(BaseEstimator):
    """The mean of some models."""

    def __init__(self, models, risk=False):
        self.models, self.risk = models, risk

    def fit(self, x, y):
        for model in self.models:
            model.fit(x, y)
        if hasattr(self.models[0], "classes_"):
            self.classes_ = self.models[0].classes_
        return self

    def predict_proba(self, x):
        return mix([model.predict_proba(x) for model in self.models], False)

    def predict(self, x):
        if hasattr(self, "classes_"):
            return self.classes_[self.predict_proba(x).argmax(axis=1)]
        return mix([model.predict(x) for model in self.models], self.risk)


def mix(answers, risk: bool):
    # A risk is a ratio, so its mean is the geometric one.
    return np.exp(np.mean(np.log(np.clip(answers, 1e-3, 1e3)), axis=0)) if risk else np.mean(answers, axis=0)


class Risk(BaseEstimator):
    """Learns the relative risk of an event from rows that can end before the event.

    A Poisson model with the baseline hazard as the exposure has the same likelihood as the model of
    Cox. So each regression model with a Poisson loss can learn a risk.
    """

    def __init__(self, model, rounds=1):
        self.model, self.rounds = model, rounds

    def fit(self, x, y):
        time, event = y["time"].to_numpy(dtype=float), y["event"].to_numpy(dtype=float)
        times, place = np.unique(time, return_inverse=True)
        events, risk = np.bincount(place, event), np.ones(len(time))
        for _ in range(self.rounds):
            # The estimate of Breslow: the events of each time, by the risk of the rows that continue.
            continues = np.bincount(place, risk)[::-1].cumsum()[::-1]
            exposure = np.maximum(np.cumsum(events / continues)[place], 1e-12)
            self.model.fit(x, event / exposure, model__sample_weight=exposure)
            risk = np.clip(self.model.predict(x), 1e-6, 1e6)
        # The usual row has a risk of 1.
        self.usual_ = float(np.median(risk))
        return self

    def predict(self, x):
        return np.clip(self.model.predict(x), 1e-6, 1e6) / self.usual_


class Numbered(ClassifierMixin, BaseEstimator):
    """Gives the classes as numbers to a model that does not read texts, and the weight of each row."""

    def __init__(self, model, balanced=False):
        self.model, self.balanced = model, balanced

    def fit(self, x, y):
        from sklearn.utils.class_weight import compute_sample_weight

        self.classes_, numbers = np.unique(y, return_inverse=True)
        self.model.fit(x, numbers, sample_weight=compute_sample_weight("balanced", numbers) if self.balanced else None)
        return self

    def predict_proba(self, x):
        return self.model.predict_proba(x)

    def predict(self, x):
        return self.classes_[self.predict_proba(x).argmax(axis=1)]


class Stack(BaseEstimator):
    """A small linear model that learns how much to trust each model (stage 31).

    `final` learns only from answers for rows that the model of the answer did not see.
    """

    def __init__(self, models, final, ordered=False):
        self.models, self.final, self.ordered = models, final, ordered

    def fit(self, x, y):
        from sklearn.base import clone
        from sklearn.model_selection import KFold, StratifiedKFold, TimeSeriesSplit

        classes = not isinstance(self.final[-1], RegressorMixin)
        if classes:
            self.classes_ = np.unique(y)
        kind = TimeSeriesSplit(3) if self.ordered else (StratifiedKFold if classes else KFold)(3, shuffle=True, random_state=42)
        answers, rows = [], []
        for learn, rest in kind.split(x, y):
            # With a date, the oldest rows of a rare class can have only one class.
            if classes and len(np.unique(y.iloc[learn])) < 2:
                continue
            answers.append(self._answers([clone(model).fit(x.iloc[learn], y.iloc[learn]) for model in self.models], x.iloc[rest]))
            rows.append(rest)
        self.final.fit(np.concatenate(answers), y.iloc[np.concatenate(rows)])
        for model in self.models:
            model.fit(x, y)
        return self

    def _answers(self, models, x):
        """The answers of the models as columns. A part of the rows can have fewer classes."""
        if not hasattr(self, "classes_"):
            return np.column_stack([model.predict(x) for model in models])
        found = []
        for model in models:
            chances = np.zeros((len(x), len(self.classes_)))
            chances[:, np.searchsorted(self.classes_, model.classes_)] = model.predict_proba(x)
            # The chances add up to 1, so the first class tells nothing new.
            found.append(chances[:, 1:])
        return np.column_stack(found)

    def predict(self, x):
        return self.final.predict(self._answers(self.models, x))

    def predict_proba(self, x):
        found = np.zeros((len(x), len(self.classes_)))
        found[:, np.searchsorted(self.classes_, self.final.classes_)] = self.final.predict_proba(self._answers(self.models, x))
        return found


def some_rows(count: int, most: int, y=None):
    """The places of some rows at random, in their order. With `y`, each class has one row or more."""
    rows = np.random.default_rng(42).permutation(count)[:most]
    if y is not None:
        rows = np.concatenate([rows, np.unique(y, return_index=True)[1]])
    return np.unique(rows)


class Sampled(BaseEstimator):
    """A slow model that learns from some of the rows."""

    def __init__(self, model, rows, classes=False):
        self.model, self.rows, self.classes = model, rows, classes

    def fit(self, x, y):
        y = np.asarray(y)
        some = some_rows(len(y), self.rows, y if self.classes else None)
        self.model.fit(x[some], y[some])
        self.fitted_ = True
        if self.classes:
            self.classes_ = self.model.classes_
        return self

    def predict(self, x):
        return self.model.predict(x)

    def predict_proba(self, x):
        return self.model.predict_proba(x)


class NearImputer(KNNImputer):
    """Fills a blank with the mean of the 5 nearest rows. It looks for them in some of the training rows."""

    ROWS = 5_000

    def fit(self, x, y=None):
        x = np.asarray(x, dtype=float)
        return super().fit(x[some_rows(len(x), self.ROWS)])


class Nearest(BaseEstimator):
    """Gives a new row the segment of its nearest row, for the methods that only know their own rows.

    With `noise`, a row that is farther than 99% of the rows of a segment are from each other has no segment: -1.
    """

    def __init__(self, noise=False):
        self.noise = noise

    def fit(self, x, labels):
        self.near_, self.labels_ = NearestNeighbors().fit(x), np.asarray(labels)
        self.limit_ = np.inf
        if self.noise:
            inside = x[self.labels_ >= 0]
            # Not the maximum: HDBSCAN can keep one far row in a segment, and then no new row is far.
            self.limit_ = float(np.quantile(NearestNeighbors().fit(inside).kneighbors(n_neighbors=1)[0], 0.99))
        return self

    def predict(self, x):
        distance, place = self.near_.kneighbors(x, n_neighbors=1)
        # A row of the training has the distance 0, so it keeps its segment.
        return np.where(distance[:, 0] <= self.limit_, self.labels_[place[:, 0]], -1)
