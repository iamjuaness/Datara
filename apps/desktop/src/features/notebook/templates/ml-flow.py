# %% [markdown]
# # Predict a column: the complete flow
#
# This notebook goes from the table to a tested model. It follows the steps of CRISP-DM: know the data, prepare it, compare the models, improve the best ones, test them and explain them.
#
# 1. Read the settings in the next cell and change them if necessary.
# 2. Select **Run all**.
# 3. Read the conclusions at the end.
#
# The rows of the test never select a model. Only the validation in the training rows does.
# %%
# The settings. Change them and run the notebook again.
TRAIN = "train"  # The table to learn from
TEST = None  # A second table with the same columns. None keeps 20% of the rows for the test
TARGET = "target"  # The column to predict
METRIC = "auto"  # The score that selects the model: see METRICS in the next cell. "auto" selects it from the column
ID = None  # The column that identifies a row. The predictions keep it
IGNORE = []  # The columns that the models must not use
GROUP = None  # The rows with the same value stay together, for example the rows of one patient
IMPUTE_BY = None  # A blank gets the usual value of the rows with the same value in this column
CLASSES = {}  # Joins classes, for example {2: "died", 3: "died"}
GOAL = 0.80  # The score that you want
LIMIT = 0.08  # With a larger difference between training and validation, a model learned its rows by heart
PENALTY = 0.25  # The part of that difference that the notebook takes from the score. 0 ignores it
TRIALS = 40  # The number of settings that each search tries
MINUTES = 5  # The maximum time of each search
ROWS = 10_000  # The comparison uses this number of rows at most. The last model uses all the rows
SEED = 42

# %%
import importlib.util
import os
import time
import warnings
from functools import partial
from pathlib import Path

import joblib
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import seaborn as sns
from sklearn import ensemble, linear_model, metrics, naive_bayes, neighbors, svm, tree
from sklearn.base import BaseEstimator, TransformerMixin, clone
from sklearn.cluster import KMeans
from sklearn.compose import ColumnTransformer, TransformedTargetRegressor
from sklearn.decomposition import PCA
from sklearn.discriminant_analysis import QuadraticDiscriminantAnalysis
from sklearn.dummy import DummyClassifier, DummyRegressor
from sklearn.feature_selection import SelectPercentile, f_classif, f_regression, mutual_info_classif, mutual_info_regression
from sklearn.inspection import permutation_importance
from sklearn.model_selection import GroupKFold, KFold, StratifiedGroupKFold, StratifiedKFold, cross_validate, learning_curve
from sklearn.pipeline import FeatureUnion, Pipeline, make_pipeline
from sklearn.preprocessing import LabelEncoder, MinMaxScaler, OneHotEncoder, StandardScaler

warnings.filterwarnings("ignore")
os.environ["PYTHONWARNINGS"] = "ignore"  # The other processes of the validation read this one
sns.set_theme(style="whitegrid", palette="deep")

FOLDS = 5
JOBS = min(FOLDS, os.cpu_count() or 1)

# The name in scikit-learn, the text, and True if a lower value is better. The last four are for a number.
METRICS = {
    "accuracy": ("accuracy", "Accuracy", False),
    "balanced_accuracy": ("balanced_accuracy", "Balanced accuracy", False),
    "f1_macro": ("f1_macro", "F1 score", False),
    "roc_auc": ("roc_auc_ovr", "AUC", False),
    "log_loss": ("neg_log_loss", "Log loss", True),
    "r2": ("r2", "R²", False),
    "mae": ("neg_mean_absolute_error", "Mean absolute error", True),
    "rmse": ("neg_root_mean_squared_error", "RMSE", True),
    "rmsle": ("neg_root_mean_squared_log_error", "RMSLE", True),
}
assert METRIC in ("auto", *METRICS), f"METRIC must be auto or one of {', '.join(METRICS)}."


def has(package):
    """True if the optional package is installed. The notebook works without it."""
    return importlib.util.find_spec(package) is not None


optional = {"xgboost": "XGBoost", "lightgbm": "LightGBM", "catboost": "CatBoost", "imblearn": "imbalanced-learn", "optuna": "Optuna", "shap": "SHAP"}
print("Installed: ", ", ".join(text for name, text in optional.items() if has(name)) or "no optional package")
print("Not installed: ", ", ".join(text for name, text in optional.items() if not has(name)) or "none")

# %% [markdown]
# ## 1. Load the data
#
# A row without the value to predict cannot teach or test a model, so the notebook removes it.
# %%
data = table(TRAIN)
assert TARGET in data, f"The table {TRAIN} has no column {TARGET}."
data = data[data[TARGET].notna()].reset_index(drop=True)
if METRIC == "auto":
    # A text, or a number with some values only, is a class.
    METRIC = "f1_macro" if not pd.api.types.is_numeric_dtype(data[TARGET]) or data[TARGET].nunique() <= 15 else "r2"
CLASS = METRIC in list(METRICS)[:5]
SCORER, SCORE, LOWER = METRICS[METRIC]
extra = table(TEST) if TEST else None
if extra is not None and TARGET in extra and extra[TARGET].notna().any():
    # The second table has the answers: it is the test.
    extra = extra[extra[TARGET].notna()].reset_index(drop=True)
    has_answers = True
else:
    has_answers = False

columns = [c for c in data if c not in {TARGET, ID, GROUP, *IGNORE}]
if extra is not None:
    missing = [c for c in columns if c not in extra]
    assert not missing, f"The table {TEST} does not have the columns {missing}. Put them in IGNORE."

print(f"{TRAIN}: {len(data):,} rows, {len(columns)} columns to learn from")
print(f"{TARGET} is {'a class' if CLASS else 'a number'}. The score is {SCORE}.")
if extra is not None:
    print(f"{TEST}: {len(extra):,} rows, {'with' if has_answers else 'without'} the column {TARGET}")
data.head()

# %% [markdown]
# ## 2. Know the data
#
# The blanks tell what to fill. The balance of the classes tells which score is fair: with 95% of one class, a model without knowledge has an accuracy of 95%.
# %%
summary = pd.DataFrame(
    {
        "type": data[columns].dtypes.astype(str),
        "blanks": data[columns].isna().sum(),
        "blanks %": (data[columns].isna().mean() * 100).round(1),
        "different values": data[columns].nunique(),
    }
).sort_values("blanks", ascending=False)
print(f"Repeated rows: {data.duplicated().sum():,}")
summary.rename_axis("column").reset_index()


# %%
def answer(values):
    """The column to predict, with its classes joined."""
    if not CLASS:
        return values.astype(float)
    # Without this, a column of codes with a blank has the classes 1.0 and 2.0.
    if pd.api.types.is_float_dtype(values) and (values % 1 == 0).all():
        values = values.astype(int)
    return values.astype(object).replace(CLASSES).astype(str)


if CLASS:
    encoder = LabelEncoder().fit(answer(data[TARGET]))
    names = [str(c) for c in encoder.classes_]
    counts = answer(data[TARGET]).value_counts()
    ratio = counts.max() / counts.min()
    print(f"Classes: {len(names)}. The largest one has {ratio:.1f} times the rows of the smallest one.")
    ax = sns.barplot(x=counts.index, y=counts.values, hue=counts.index, legend=False)
    for i, count in enumerate(counts):
        ax.text(i, count, f"{count:,} ({count / counts.sum():.0%})", ha="center", va="bottom")
    ax.set(title=f"Rows of each class of {TARGET}", xlabel="", ylabel="Rows")
else:
    names, ratio = [], 1.0
    assert METRIC != "rmsle" or data[TARGET].min() >= 0, "RMSLE needs a column without negative numbers. Change METRIC."
    display(data[TARGET].describe().rename_axis("value").reset_index())
    ax = sns.histplot(data[TARGET], kde=True)
    ax.set(title=f"Distribution of {TARGET}", ylabel="Rows")
plt.show()

# %%
numbers = [c for c in columns if pd.api.types.is_numeric_dtype(data[c]) and data[c].nunique() > 10]
groups_ = [c for c in columns if c not in numbers and 1 < data[c].nunique() <= 12]
view = data.sample(min(len(data), 5000), random_state=SEED).assign(answer=lambda d: answer(d[TARGET]))


def grid(items, draw, title):
    """One small chart for each column."""
    if not items:
        return
    rows = -(-len(items) // 3)
    figure, axes = plt.subplots(rows, 3, figsize=(14, 3.6 * rows), squeeze=False)
    for ax in axes.flat[len(items) :]:
        ax.axis("off")
    for ax, item in zip(axes.flat, items):
        draw(item, ax)
        ax.set_title(str(item))
    figure.suptitle(title, fontweight="bold")
    figure.tight_layout()
    plt.show()


def number_chart(c, ax):
    if CLASS:
        sns.histplot(view, x=c, hue="answer", stat="density", common_norm=False, element="step", alpha=0.35, bins=25, ax=ax)
    else:
        sns.regplot(view, x=c, y="answer", scatter_kws={"s": 10, "alpha": 0.4}, line_kws={"color": "darkorange"}, ax=ax)
    ax.set(xlabel="", ylabel="")


def group_chart(c, ax):
    if CLASS:
        pd.crosstab(view[c], view["answer"], normalize="index").plot.bar(stacked=True, ax=ax, legend=False, rot=30)
        ax.set(xlabel="", ylabel="Part of the rows")
    else:
        sns.boxplot(view, x=c, y="answer", ax=ax)
        ax.set(xlabel="", ylabel="")


grid(numbers[:9], number_chart, f"The numbers and {TARGET}")
grid(groups_[:9], group_chart, f"The groups and {TARGET}")

# %%
if len(numbers) > 1:
    relation = view[numbers[:20]].corr(method="spearman")
    plt.figure(figsize=(min(12, 3 + 0.6 * len(relation)), min(10, 2 + 0.5 * len(relation))))
    sns.heatmap(relation, cmap="vlag", center=0, vmin=-1, vmax=1, annot=len(relation) <= 12, fmt=".2f")
    plt.title("Relation between the numbers (Spearman)")
    plt.show()

# %% [markdown]
# ## 3. Prepare the data
#
# Each step learns only from the training rows of each part of the validation. If a step also learned from the validation rows, the score would be too high.
#
# - `clean` corrects each row alone. Add your own columns in `new_columns`. The knowledge of the subject helps here more than another model.
# - `FillBlanks` fills a blank with the usual value of similar rows (`IMPUTE_BY`), or with the usual value of the column.
# - `Different` removes a column that says the same as another one.
# %%
def new_columns(frame):
    """Your new columns. For example: frame["price_per_meter"] = frame["price"] / frame["meters"]"""
    return frame


def clean(frame):
    """Corrects the types. It uses only the values of the same row."""
    frame = frame[columns].copy()
    for c in columns:
        if pd.api.types.is_datetime64_any_dtype(frame[c]):
            parts = frame[c].dt
            frame = frame.drop(columns=c).assign(**{f"{c} year": parts.year, f"{c} month": parts.month, f"{c} weekday": parts.weekday, f"{c} hour": parts.hour})
        elif pd.api.types.is_numeric_dtype(frame[c]) or pd.api.types.is_bool_dtype(frame[c]):
            frame[c] = frame[c].astype(float).replace([np.inf, -np.inf], np.nan)
        else:
            text = frame[c].astype(object)
            frame[c] = text.where(text.isna(), text.astype(str).str.strip())
    return new_columns(frame)


def usual(values):
    """The median of a number, or the most frequent value of a code or a text."""
    known = values.dropna()
    is_number = pd.api.types.is_numeric_dtype(values)
    if known.empty:
        return 0.0 if is_number else "none"
    return known.median() if is_number and known.nunique() > 10 else known.mode().iloc[0]


class FillBlanks(TransformerMixin, BaseEstimator):
    """Fills the blanks with the usual value of similar rows, and then with the usual value of the column."""

    def __init__(self, by=None):
        self.by = by

    def fit(self, X, y=None):
        self.usual_ = {c: usual(X[c]) for c in X}
        parts = list(X.groupby(self.by)) if self.by in X else []
        # A group with some rows only does not tell what is usual.
        self.groups_ = {c: {key: usual(part[c]) for key, part in parts if part[c].notna().sum() >= 3} for c in X if c != self.by}
        return self

    def transform(self, X):
        X = X.copy()
        for c, value in self.usual_.items():
            if self.groups_.get(c):
                X[c] = X[c].fillna(X[self.by].map(self.groups_[c]))
            X[c] = X[c].fillna(value)
        return X


class Different(TransformerMixin, BaseEstimator):
    """Removes a column with a correlation over the limit with a column before it."""

    def __init__(self, limit=0.90):
        self.limit = limit

    def fit(self, X, y=None):
        relation = X.corr().abs().to_numpy()
        self.keep_ = [c for i, c in enumerate(X) if not (relation[:i, i] > self.limit).any()]
        return self

    def transform(self, X):
        return X[self.keep_]


X_all = clean(data)
is_text = [c for c in X_all if not pd.api.types.is_numeric_dtype(X_all[c])]
# A name or a code that is different in almost each row teaches nothing.
useless = [c for c in X_all if X_all[c].nunique() < 2 or (c in is_text and X_all[c].nunique() > max(50, len(X_all) / 5))]
kept = [c for c in X_all if c not in useless]
is_text = [c for c in is_text if c in kept]
is_number = [c for c in kept if c not in is_text]
X_all = X_all[kept]
y_all = encoder.transform(answer(data[TARGET])) if CLASS else answer(data[TARGET]).to_numpy()
g_all = data[GROUP].astype(str).to_numpy() if GROUP else None
print(f"{len(is_number)} numbers and {len(is_text)} texts. Without use: {useless or 'none'}")


# %%
def folds_of(X, y, groups, parts=FOLDS):
    """The parts of the validation. Each one has the same classes, and a group is in one part only."""
    if groups is not None:
        parts = min(parts, len(set(groups)))
        assert parts > 1, f"The column {GROUP} has only one group."
    if CLASS:
        splitter = (StratifiedKFold if groups is None else StratifiedGroupKFold)(parts, shuffle=True, random_state=SEED)
    else:
        splitter = (KFold if groups is None else GroupKFold)(parts, shuffle=True, random_state=SEED)
    return list(splitter.split(X, y, groups))


if has_answers:
    X_test = clean(extra)[kept]
    y_test = answer(extra[TARGET])
    if CLASS:
        unknown = sorted(set(y_test) - set(names))
        assert not unknown, f"The test has classes that the training does not have: {unknown}. Join them in CLASSES."
        y_test = encoder.transform(y_test)
    y_test = np.asarray(y_test)
    X_train, y_train, g_train = X_all, y_all, g_all
else:
    learn, keep = folds_of(X_all, y_all, g_all)[0]
    X_train, y_train, g_train = X_all.iloc[learn], y_all[learn], None if g_all is None else g_all[learn]
    X_test, y_test = X_all.iloc[keep], y_all[keep]

if len(X_train) > ROWS:
    some = np.sort(np.random.default_rng(SEED).permutation(len(X_train))[:ROWS])
    X_train, y_train, g_train = X_train.iloc[some], y_train[some], None if g_train is None else g_train[some]
X_train, X_test = X_train.reset_index(drop=True), X_test.reset_index(drop=True)
folds = folds_of(X_train, y_train, g_train)

prepare = [
    ("blanks", FillBlanks(IMPUTE_BY)),
    (
        "columns",
        ColumnTransformer(
            [
                ("number", StandardScaler(), is_number),
                ("text", OneHotEncoder(handle_unknown="infrequent_if_exist", max_categories=15, sparse_output=False), is_text),
            ],
            verbose_feature_names_out=False,
        ).set_output(transform="pandas"),
    ),
    ("different", Different(0.90)),
]
ready = Pipeline(prepare).fit(X_train)
X_ready = ready.transform(X_train)
assert not X_ready.isna().any().any() and not ready.transform(X_test).isna().any().any()
print(f"Training: {len(X_train):,} rows. Test: {len(X_test):,} rows. Columns after the preparation: {X_ready.shape[1]}")
moved = [c for c in is_number if not X_train[c].quantile(0.05) <= X_test[c].median() <= X_train[c].quantile(0.95)]
if moved:
    print(f"Caution: the test has other values in {moved}. A number of a row or of a date does this. Put these columns in IGNORE.")

# %% [markdown]
# ### The principal components
#
# The two components are a map of all the columns. If the colors are in different areas, the columns can tell the answer. If the test is in another place of the map than the training, a column changed.
# %%
if X_ready.shape[1] > 1:
    pca = PCA(2, random_state=SEED).fit(X_ready)
    figure, axes = plt.subplots(1, 2, figsize=(14, 5), sharex=True, sharey=True)
    for ax, title, X, y in ((axes[0], "Training", X_ready, y_train), (axes[1], "Test", ready.transform(X_test), y_test)):
        points = pca.transform(X)
        color = np.array(names)[y] if CLASS else y
        sns.scatterplot(x=points[:, 0], y=points[:, 1], hue=color, hue_order=names if CLASS else None, alpha=0.7, ax=ax)
        ax.set(title=title, xlabel="Component 1", ylabel="Component 2")
    plt.show()
    print(f"The two components keep {pca.explained_variance_ratio_.sum():.0%} of the information.")
    weights = pd.DataFrame(pca.components_.T, index=X_ready.columns, columns=["component 1", "component 2"]).round(3)
    display(weights.assign(total=weights.abs().sum(axis=1)).sort_values("total", ascending=False).head(12).rename_axis("column").reset_index())

# %% [markdown]
# ## 4. Compare the models
#
# Each model has the same preparation. The models that know the weight of a class use it. The others get new rows of the small classes with SMOTE and Tomek, if the package imbalanced-learn is installed.
# %%
unbalanced = CLASS and ratio >= 1.5 and METRIC in ("f1_macro", "balanced_accuracy")
W = {"class_weight": "balanced"} if unbalanced else {}
smote = None
if unbalanced and has("imblearn") and np.bincount(y_train).min() >= 10:
    from imblearn.combine import SMOTETomek
    from imblearn.pipeline import Pipeline as SamplingPipeline

    smote = SMOTETomek(random_state=SEED)

if len(X_ready) * X_ready.shape[1] < 200_000:
    column_score = partial(mutual_info_classif if CLASS else mutual_info_regression, random_state=SEED)
else:
    column_score = f_classif if CLASS else f_regression  # The mutual information is slow with many rows


def pipeline(model, new_rows=False):
    """The preparation, the selection of the best columns and the model."""
    steps = [*prepare, ("select", SelectPercentile(column_score, percentile=80)), ("model", model)]
    if new_rows and smote is not None:
        return clone(SamplingPipeline([*steps[:-2], ("smote", smote), *steps[-2:]]))
    if METRIC == "rmsle":
        # The error of the logarithm is the error that this score measures.
        return clone(TransformedTargetRegressor(Pipeline(steps), func=np.log1p, inverse_func=np.expm1))
    return clone(Pipeline(steps))


def with_distances(model):
    """Adds the distance to 8 centers to the columns."""
    centers = min(8, len(np.unique(X_ready.to_numpy(), axis=0)))
    return make_pipeline(FeatureUnion([("same", "passthrough"), ("centers", KMeans(centers, random_state=SEED))]), model)


R = {"random_state": SEED}
near = min(25, len(X_train) // 10 + 1)
if CLASS:
    models = {
        "Baseline": pipeline(DummyClassifier(strategy="prior")),
        "Logistic regression": pipeline(linear_model.LogisticRegression(max_iter=2000, **W)),
        "Decision tree": pipeline(tree.DecisionTreeClassifier(max_depth=5, min_samples_leaf=7, **W, **R)),
        "Nearest neighbors": pipeline(neighbors.KNeighborsClassifier(near), True),
        "SVM": pipeline(svm.SVC(**W, **R)),
        "Naive Bayes": pipeline(naive_bayes.GaussianNB(), True),
        "Complement naive Bayes": pipeline(make_pipeline(MinMaxScaler(clip=True), naive_bayes.ComplementNB())),
        "Quadratic discriminant": pipeline(QuadraticDiscriminantAnalysis(reg_param=0.5), True),
        "Centers and logistic": pipeline(with_distances(linear_model.LogisticRegression(max_iter=2000, **W))),
        "AdaBoost": pipeline(ensemble.AdaBoostClassifier(tree.DecisionTreeClassifier(max_depth=2), n_estimators=100, learning_rate=0.3, **R), True),
        "Random forest": pipeline(ensemble.RandomForestClassifier(300, max_depth=8, min_samples_leaf=3, **W, **R)),
        "Extra trees": pipeline(ensemble.ExtraTreesClassifier(300, max_depth=8, min_samples_leaf=3, **W, **R)),
        "Gradient boosting": pipeline(ensemble.GradientBoostingClassifier(max_depth=3, subsample=0.8, learning_rate=0.05, **R), True),
        "Histogram boosting": pipeline(ensemble.HistGradientBoostingClassifier(learning_rate=0.05, max_leaf_nodes=15, **W, **R)),
    }
    if METRIC in ("roc_auc", "log_loss"):
        models.pop("SVM")  # It gives no chance of each class
else:
    models = {
        "Baseline": pipeline(DummyRegressor()),
        "Ridge": pipeline(linear_model.Ridge()),
        "Elastic net": pipeline(linear_model.ElasticNetCV(random_state=SEED)),
        "Decision tree": pipeline(tree.DecisionTreeRegressor(max_depth=5, min_samples_leaf=7, **R)),
        "Nearest neighbors": pipeline(neighbors.KNeighborsRegressor(near)),
        "SVM": pipeline(TransformedTargetRegressor(svm.SVR(), transformer=StandardScaler())),
        "Centers and ridge": pipeline(with_distances(linear_model.Ridge())),
        "AdaBoost": pipeline(ensemble.AdaBoostRegressor(tree.DecisionTreeRegressor(max_depth=4), n_estimators=100, learning_rate=0.3, **R)),
        "Random forest": pipeline(ensemble.RandomForestRegressor(300, max_depth=10, min_samples_leaf=3, **R)),
        "Extra trees": pipeline(ensemble.ExtraTreesRegressor(300, max_depth=10, min_samples_leaf=3, **R)),
        "Gradient boosting": pipeline(ensemble.GradientBoostingRegressor(max_depth=3, subsample=0.8, learning_rate=0.05, **R)),
        "Histogram boosting": pipeline(ensemble.HistGradientBoostingRegressor(learning_rate=0.05, max_leaf_nodes=15, **R)),
    }
# The validation already uses the processors, so each model uses one.
if has("lightgbm"):
    from lightgbm import LGBMClassifier, LGBMRegressor

    light = {"n_estimators": 200, "learning_rate": 0.05, "num_leaves": 15, "n_jobs": 1, "verbose": -1, **R}
    models["LightGBM"] = pipeline(LGBMClassifier(**light, **W) if CLASS else LGBMRegressor(**light))
if has("xgboost"):
    from xgboost import XGBClassifier, XGBRegressor

    extreme = {"n_estimators": 200, "learning_rate": 0.05, "max_depth": 4, "subsample": 0.8, "n_jobs": 1, **R}
    models["XGBoost"] = pipeline((XGBClassifier if CLASS else XGBRegressor)(**extreme), True)
if has("catboost"):
    from catboost import CatBoostClassifier, CatBoostRegressor

    cat = {"iterations": 300, "learning_rate": 0.05, "depth": 5, "thread_count": 1, "verbose": 0, "allow_writing_files": False, "random_seed": SEED}
    models["CatBoost"] = pipeline(CatBoostClassifier(**cat, **({"auto_class_weights": "Balanced"} if W else {})) if CLASS else CatBoostRegressor(**cat))
print(f"{len(models)} models. New rows for the small classes: {'yes' if smote is not None else 'no'}")

# %%
SECOND = ("accuracy", "Accuracy") if CLASS and METRIC != "accuracy" else ("f1_macro", "F1 score") if CLASS else ("neg_mean_absolute_error", "Mean absolute error")
if METRIC == "mae":
    SECOND = ("r2", "R²")


def measure(model, X=None, y=None, parts=None):
    """Trains and scores a model in each part of the validation."""
    X, y, parts = (X_train, y_train, folds) if X is None else (X, y, parts)
    start = time.perf_counter()
    scores = cross_validate(model, X, y, cv=parts, scoring={"main": SCORER, "second": SECOND[0]}, return_train_score=True, n_jobs=JOBS, error_score="raise")
    validation, training = scores["test_main"].mean(), scores["train_main"].mean()
    # An error has no limit, so its difference is a part of the error.
    gap = (training - validation) / (abs(validation) or 1) if LOWER else training - validation
    return {
        SCORE: abs(validation),
        "±": scores["test_main"].std(),
        "Training": abs(training),
        "Difference": gap,
        "By heart": "yes" if gap > LIMIT else "no",
        SECOND[1]: abs(scores["test_second"].mean()),
        "Seconds": time.perf_counter() - start,
        "Value": validation - PENALTY * max(0, gap - LIMIT) * (abs(validation) if LOWER else 1),
    }


measured = {}
for name, model in list(models.items()):
    try:
        measured[name] = measure(model)
        print(f"{name:<24} {SCORE} {measured[name][SCORE]:.4f}  difference {measured[name]['Difference']:+.3f}")
    except Exception as error:
        models.pop(name)
        print(f"{name:<24} left out: {str(error).strip().splitlines()[-1][:120]}")


assert len(models) > 1, "No model can learn from this table. Read the reasons above."


def ranking():
    """The models from the best to the worst. `Value` is the score without a part of the difference."""
    return pd.DataFrame(measured).T.rename_axis("Model").sort_values("Value", ascending=False).infer_objects()


ranking().round(4).reset_index()


# %%
def compare_chart(ranked, title):
    """The score in the validation and in the training of each model."""
    x = np.arange(len(ranked))
    figure, ax = plt.subplots(figsize=(max(9, 0.8 * len(ranked)), 5))
    ax.bar(x - 0.2, ranked[SCORE], 0.38, yerr=ranked["±"], label="Validation", color="steelblue")
    ax.bar(x + 0.2, ranked["Training"], 0.38, label="Training", color="darkorange")
    for i, (_, row) in enumerate(ranked.iterrows()):
        ax.text(i, max(row[SCORE] + row["±"], row["Training"]), f"{row['Difference']:+.2f}", ha="center", va="bottom", fontsize=8, color="firebrick" if row["Difference"] > LIMIT else "green")
    if not LOWER:
        ax.axhline(GOAL, color="gray", linestyle="--", linewidth=1, label=f"Goal {GOAL:g}")
    ax.set_xticks(x, ranked.index, rotation=35, ha="right")
    ax.set(title=title, ylabel=SCORE + (" (lower is better)" if LOWER else ""))
    ax.legend()
    plt.show()


compare_chart(ranking(), "Validation and training. A red number tells that the model learned by heart")

# %% [markdown]
# ### The learning curves
#
# If the two lines are far apart at the end, the model learns by heart: use a simpler model or more rows. If they are together and low, the model needs better columns.
# %%
best_four = [n for n in ranking().index if n != "Baseline"][:4]


def learning_chart(name, ax):
    sizes, training, validation = learning_curve(models[name], X_train, y_train, cv=folds, scoring=SCORER, train_sizes=np.linspace(0.3, 1, 5), n_jobs=JOBS, shuffle=True, random_state=SEED)
    for values, label, color in ((training, "Training", "darkorange"), (validation, "Validation", "steelblue")):
        values = np.abs(values)
        ax.plot(sizes, values.mean(axis=1), "o-", label=label, color=color)
        ax.fill_between(sizes, values.mean(axis=1) - values.std(axis=1), values.mean(axis=1) + values.std(axis=1), color=color, alpha=0.15)
    ax.set(xlabel="Training rows", ylabel=SCORE)
    ax.legend()


grid(best_four, learning_chart, "Learning curves of the best models")

# %% [markdown]
# ## 5. Improve the best models
#
# A search tries many settings and scores each one with the same validation. It takes a part of the difference from the score, so it does not prefer the settings that learn by heart.
#
# The first search uses random settings. The second one is Optuna, which learns from the settings that it tried. Without Optuna, the second search is random too.
# %%
SPACES = {
    "Logistic regression": {"C": (0.01, 30.0)},
    "Ridge": {"alpha": (0.01, 300.0)},
    "Decision tree": {"max_depth": (3, 10), "min_samples_leaf": (3, 40), "min_samples_split": (4, 40)},
    "Nearest neighbors": {"n_neighbors": (3, max(5, min(60, len(X_train) // 5))), "weights": ["uniform", "distance"], "p": [1, 2]},
    "SVM": {"C": (0.05, 50.0), "gamma": (0.001, 1.0)} if CLASS else {"regressor__C": (0.05, 50.0), "regressor__epsilon": (0.01, 0.5)},
    "Naive Bayes": {"var_smoothing": (1e-9, 1.0)},
    "Quadratic discriminant": {"reg_param": (0.01, 1.0)},
    "AdaBoost": {"n_estimators": (50, 300), "learning_rate": (0.01, 1.0)},
    "Gradient boosting": {"n_estimators": (50, 400), "learning_rate": (0.01, 0.2), "max_depth": (2, 5), "min_samples_leaf": (3, 40), "subsample": (0.5, 1.0)},
    "Histogram boosting": {"max_iter": (50, 400), "learning_rate": (0.01, 0.2), "max_leaf_nodes": (4, 40), "min_samples_leaf": (5, 60), "l2_regularization": (0.001, 10.0)},
    "LightGBM": {"n_estimators": (50, 500), "learning_rate": (0.01, 0.2), "num_leaves": (4, 40), "min_child_samples": (5, 60), "reg_lambda": (0.001, 10.0), "colsample_bytree": (0.4, 1.0)},
    "XGBoost": {"n_estimators": (50, 500), "learning_rate": (0.01, 0.2), "max_depth": (2, 7), "min_child_weight": (1, 20), "reg_lambda": (0.1, 20.0), "subsample": (0.5, 1.0), "colsample_bytree": (0.4, 1.0)},
    "CatBoost": {"iterations": (100, 600), "learning_rate": (0.01, 0.2), "depth": (3, 7), "l2_leaf_reg": (0.5, 20.0)},
}
for forest in ("Random forest", "Extra trees"):
    SPACES[forest] = {"n_estimators": (200, 600), "max_depth": (4, 14), "min_samples_leaf": (1, 12), "max_features": ["sqrt", "log2", 0.5]}
START = "regressor__" if METRIC == "rmsle" else ""


def space_of(name):
    return {f"{START}select__percentile": (30, 100), **{f"{START}model__{key}": options for key, options in SPACES.get(name, {}).items()}}


def random_value(options, rng):
    if isinstance(options, list):
        return options[rng.integers(len(options))]
    low, high = options
    return int(rng.integers(low, high + 1)) if isinstance(low, int) else float(np.exp(rng.uniform(np.log(low), np.log(high))))


def optuna_value(trial, key, options):
    if isinstance(options, list):
        return trial.suggest_categorical(key, options)
    low, high = options
    return trial.suggest_int(key, low, high) if isinstance(low, int) else trial.suggest_float(key, low, high, log=True)


def keep_best(name, how, tried):
    """Adds the best settings of a search to the comparison, if they are better than the first ones."""
    value, settings, result = max(tried, key=lambda t: t[0])
    print(f"{name}, {how}: {len(tried)} settings. {SCORE} {measured[name][SCORE]:.4f} → {result[SCORE]:.4f}, difference {measured[name]['Difference']:+.3f} → {result['Difference']:+.3f}")
    if value > measured[name]["Value"]:
        models[f"{name} ({how})"] = clone(models[name]).set_params(**settings)
        measured[f"{name} ({how})"] = result
        for key, chosen in settings.items():
            print(f"    {key.split('__', 1)[1]} = {chosen if not isinstance(chosen, float) else round(chosen, 4)}")
    else:
        print("    The first settings are better.")


def random_search(name):
    rng, end, tried = np.random.default_rng(SEED), time.monotonic() + 60 * MINUTES, []
    while len(tried) < TRIALS and (not tried or time.monotonic() < end):
        settings = {key: random_value(options, rng) for key, options in space_of(name).items()}
        result = measure(clone(models[name]).set_params(**settings))
        tried.append((result["Value"], settings, result))
    keep_best(name, "random", tried)


def optuna_search(name):
    import optuna

    optuna.logging.set_verbosity(optuna.logging.WARNING)
    tried = []

    def attempt(trial):
        settings = {key: optuna_value(trial, key, options) for key, options in space_of(name).items()}
        result = measure(clone(models[name]).set_params(**settings))
        tried.append((result["Value"], settings, result))
        return result["Value"]

    study = optuna.create_study(direction="maximize", sampler=optuna.samplers.TPESampler(seed=SEED))
    study.optimize(attempt, n_trials=TRIALS, timeout=60 * MINUTES)
    keep_best(name, "Optuna", tried)


best_three = [n for n in ranking().index if n != "Baseline"][:3]
random_search(best_three[0])

# %%
for name in best_three if has("optuna") else best_three[1:]:
    (optuna_search if has("optuna") else random_search)(name)

# %% [markdown]
# ### Join the best models
#
# Stacking trains a small model on the answers of the three best ones. It helps if the models make different errors.
# %%
def family(name):
    return name.split(" (")[0]


ranked = [n for n in ranking().index if n != "Baseline"]
team = [next(n for n in ranked if family(n) == f) for f in dict.fromkeys(map(family, ranked))][:3]
if len(team) > 1:
    members = [(f"m{i}", models[n]) for i, n in enumerate(team)]
    if CLASS:
        stack = ensemble.StackingClassifier(members, linear_model.LogisticRegression(**W), cv=3)
    else:
        stack = ensemble.StackingRegressor(members, linear_model.RidgeCV(), cv=3)
    print("Together:", ", ".join(team))
    models["Stacking"] = stack
    measured["Stacking"] = measure(stack)
compare_chart(ranking().head(12), "The best models after the search")
ranking().round(4).reset_index()

# %% [markdown]
# ## 6. Test the models
#
# The test rows are new for all the models. **The model with the best `Value` in the validation is the selected one**, also if another model has a better score here. To select with the test would make its score too high.
# %%
selected = next(n for n in ranking().index if n != "Baseline")
fitted = {name: clone(model).fit(X_train, y_train) for name, model in models.items()}
test_scores = {}
for name, model in fitted.items():
    guess = model.predict(X_test)
    if CLASS:
        row = {
            "Accuracy": metrics.accuracy_score(y_test, guess),
            "Precision": metrics.precision_score(y_test, guess, average="macro", zero_division=0),
            "Recall": metrics.recall_score(y_test, guess, average="macro", zero_division=0),
            "F1 score": metrics.f1_score(y_test, guess, average="macro"),
            "F1 score (weighted)": metrics.f1_score(y_test, guess, average="weighted"),
        }
    else:
        row = {"R²": metrics.r2_score(y_test, guess), "Mean absolute error": metrics.mean_absolute_error(y_test, guess), "RMSE": metrics.root_mean_squared_error(y_test, guess)}
    try:
        row[SCORE] = abs(metrics.get_scorer(SCORER)(model, X_test, y_test))
    except ValueError:
        row[SCORE] = np.nan  # For example, the AUC of a test without one of the classes
    test_scores[name] = {**row, "Selected": "yes" if name == selected else ""}
test_table = pd.DataFrame(test_scores).T.infer_objects().sort_values(SCORE, ascending=LOWER)
print(f"Selected with the validation: {selected}. {SCORE} in the test: {test_scores[selected][SCORE]:.4f}")
test_table.round(4).rename_axis("Model").reset_index()

# %%
guess = fitted[selected].predict(X_test)
if CLASS:
    print(metrics.classification_report(y_test, guess, labels=range(len(names)), target_names=names, zero_division=0))

    def matrix(name, ax):
        metrics.ConfusionMatrixDisplay.from_predictions(y_test, fitted[name].predict(X_test), labels=range(len(names)), display_labels=names, cmap="Blues", colorbar=False, ax=ax)
        ax.grid(False)

    grid([selected, *(n for n in ranking().index if n not in (selected, "Baseline"))][:9], matrix, "Confusion matrices in the test. The first one is of the selected model")
    if len(names) == 2:
        figure, ax = plt.subplots(figsize=(6, 5))
        for name in dict.fromkeys([selected, *team]):
            metrics.RocCurveDisplay.from_estimator(fitted[name], X_test, y_test, name=name, ax=ax)
        ax.plot([0, 1], [0, 1], "--", color="gray")
        ax.set_title("ROC curve in the test")
        plt.show()
else:
    figure, axes = plt.subplots(1, 2, figsize=(13, 5))
    axes[0].scatter(y_test, guess, alpha=0.5)
    axes[0].axline((float(np.mean(y_test)),) * 2, slope=1, color="gray", linestyle="--")
    axes[0].set(title="Real value and prediction", xlabel="Real value", ylabel="Prediction")
    sns.histplot(y_test - guess, kde=True, ax=axes[1])
    axes[1].set(title="Errors (real value − prediction)", xlabel="Error", ylabel="Rows")
    plt.show()

# %%
bars = [c for c in test_table if c in ("Accuracy", "Precision", "Recall", "F1 score (weighted)")] if CLASS else [SCORE]
ax = test_table.head(10)[bars].astype(float).plot.bar(figsize=(13, 5), rot=30, width=0.8)
if CLASS:
    ax.axhline(GOAL, color="firebrick", linestyle="--", label=f"Goal {GOAL:g}")
    ax.set_ylim(0, 1.05)
ax.legend(loc="lower right")
ax.set(title="The models in the test", xlabel="")
plt.show()

# %% [markdown]
# ## 7. Explain the model
#
# The importance of a column is the loss of the score when its values change places. A column that helps the model is not the cause of the answer.
# %%
found = permutation_importance(fitted[selected], X_test, y_test, scoring=SCORER, n_repeats=10, random_state=SEED, n_jobs=JOBS)
importance = pd.DataFrame({"importance": found.importances_mean, "±": found.importances_std}, index=X_test.columns).sort_values("importance", ascending=False)
top = importance.head(20)[::-1]
top["importance"].plot.barh(xerr=top["±"], figsize=(9, 0.4 * len(top) + 1.5), color="steelblue")
plt.title(f"The columns that help {selected}")
plt.xlabel(f"Loss of the score ({SCORE})")
plt.show()
scores_ = pd.Series(column_score(X_ready, y_train) if isinstance(column_score, partial) else column_score(X_ready, y_train)[0], index=X_ready.columns)
print("The columns with the strongest relation with the answer, each one alone:")
scores_.sort_values(ascending=False).head(15).round(4).rename("score").rename_axis("column").reset_index()

# %% [markdown]
# SHAP divides the answer of one row between its columns. The first chart has some rows of the test. The second one explains one row.
# %%
if has("shap"):
    import shap

    # Stacking has no columns of its own, so the best single model explains.
    single = selected if selected != "Stacking" else team[0]
    inside = fitted[single]
    inside = inside.regressor_ if METRIC == "rmsle" else inside
    before, last = inside[:-1], inside[-1]
    shown = [str(c) for c in inside.named_steps["select"].get_feature_names_out()]
    some_rows = np.random.default_rng(SEED).permutation(len(X_test))[:40]
    background, rows = before.transform(X_train.sample(min(20, len(X_train)), random_state=SEED)), before.transform(X_test.iloc[some_rows])

    def output(values):
        if not CLASS:
            return last.predict(values)
        if hasattr(last, "predict_proba"):
            return last.predict_proba(values)[:, -1]
        scores = last.decision_function(values)
        return scores if scores.ndim == 1 else scores[:, -1]

    explained = shap.PermutationExplainer(output, np.asarray(background), feature_names=shown, seed=SEED)(np.asarray(rows), max_evals=2 * (2 * len(shown) + 1))
    print(f"{single}: the effect on " + (f"the chance of {names[-1]}" if CLASS else TARGET))
    shap.plots.beeswarm(explained, max_display=15, show=False)
    plt.show()
    shap.plots.waterfall(explained[0], max_display=12, show=False)
    plt.show()
else:
    print("SHAP is not installed. Select Packages, install shap and run this cell again.")

# %% [markdown]
# ## 8. Save the model and predict
#
# The last training uses all the rows with an answer. The file has the preparation and the model. To open it in another notebook, first run the cells of the section 3, because the file uses their functions.
# %%
everything = has_answers and extra is not None
X_last = pd.concat([X_all, clean(extra)[kept]], ignore_index=True) if everything else X_all
y_last = np.concatenate([y_all, y_test]) if everything else y_all
final = clone(models[selected]).fit(X_last, y_last)

folder = Path("models")
folder.mkdir(exist_ok=True)
file = folder / f"{TARGET} {selected}.joblib".replace("/", "-")
joblib.dump({"model": final, "columns": kept, "classes": names}, file)
ranking().join(test_table.drop(columns="Selected").add_prefix("Test: ")).to_csv(folder / "scores.csv")
again = joblib.load(file)["model"]
assert (again.predict(X_test) == final.predict(X_test)).all(), "The saved model gives other answers."
print(f"Saved and checked: {file.resolve()} ({file.stat().st_size / 1e6:.1f} MB)")

log_model(
    selected,
    metric=SCORE,
    score=measured[selected][SCORE],
    train=measured[selected]["Training"],
    test=test_scores[selected][SCORE],
    lower_is_better=LOWER,
    target=TARGET,
    columns=len(kept),
    settings={key.split("__")[-1]: value for key, value in models[selected].get_params().items() if key in space_of(family(selected))},
)

# %%
if extra is not None and not has_answers:
    X_new = clean(extra)[kept]
    predictions = extra[[ID]].copy() if ID else pd.DataFrame(index=extra.index)
    if CLASS and METRIC in ("roc_auc", "log_loss"):
        chances = final.predict_proba(X_new)
        if len(names) == 2:
            predictions[TARGET] = chances[:, 1]
        else:
            predictions[names] = chances
    else:
        guess = final.predict(X_new)
        predictions[TARGET] = encoder.inverse_transform(guess) if CLASS else guess
        if CLASS and not CLASSES:
            # The same type as the column of the training table.
            predictions[TARGET] = predictions[TARGET].map(dict(zip(answer(data[TARGET]), data[TARGET])))
    save(predictions, f"{TARGET} predictions")
    display(predictions.head())
else:
    print("To predict new rows, write the name of their table in TEST. The table must not have the column to predict.")

# %% [markdown]
# ## 9. Conclusions
#
# Datara can write an explanation of these numbers: open the actions of the next cell and select **Explain with AI**.
# %%
best, base = measured[selected], measured.get("Baseline")
hearts = [n for n, row in measured.items() if row["By heart"] == "yes"]
print(f"Data: {len(X_train):,} training rows, {len(X_test):,} test rows, {len(kept)} columns. Target: {TARGET}" + (f", with the classes {', '.join(names)}." if CLASS else "."))
print(f"Selected model: {selected}.")
print(f"{SCORE} in the validation: {best[SCORE]:.4f} ± {best['±']:.4f}. In the training: {best['Training']:.4f}. In the test: {test_scores[selected][SCORE]:.4f}.")
if base:
    print(f"A model without knowledge has {base[SCORE]:.4f}.")
if not LOWER:
    print(f"The goal is {GOAL:g}. The test {'reaches' if test_scores[selected][SCORE] >= GOAL else 'does not reach'} it.")
if best["By heart"] == "yes":
    print("Caution: the selected model learned a part of its rows by heart. New rows can have a lower score.")
if abs(test_scores[selected][SCORE] - best[SCORE]) > 2 * best["±"]:
    print("Caution: the test and the validation are different. Compare the rows of the two tables before you trust the model.")
if len(X_test) < 100:
    print(f"Caution: {len(X_test)} test rows are few. One more error changes the accuracy by {1 / len(X_test):.1%}." if CLASS else f"Caution: {len(X_test)} test rows are few.")
print(f"{len(hearts)} of {len(measured)} models learned by heart: {', '.join(hearts) or 'none'}.")
helpful = importance[importance["importance"] > importance["±"]].head(5)
print("The columns that help the most: " + (", ".join(map(str, helpful.index)) or "no column alone") + ".")
