def divide(a, b):
    """A division by zero is blank."""
    if isinstance(b, pd.Series):
        return choose(b != 0, a / b, pd.NA)
    return pd.NA if pd.isna(b) or b == 0 else a / b
