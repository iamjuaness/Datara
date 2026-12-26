"""The models that scikit-learn does not have (stage 24). A model file names these classes, so do not rename them."""

from __future__ import annotations

import numpy as np
from sklearn.base import BaseEstimator, ClassifierMixin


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
