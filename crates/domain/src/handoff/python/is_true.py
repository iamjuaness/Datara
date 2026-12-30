def is_true(condition):
    """A blank condition is not true."""
    if isinstance(condition, pd.Series):
        return condition.fillna(False).astype(bool)
    return not pd.isna(condition) and bool(condition)
