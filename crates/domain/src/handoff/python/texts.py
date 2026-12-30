def texts(value):
    """Gives the value as text. A blank is an empty text."""
    if isinstance(value, pd.Series):
        return value.astype("large_string[pyarrow]").fillna("")
    return "" if pd.isna(value) else str(value)
