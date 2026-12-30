def calculate(function, value):
    """Uses a function of NumPy. A blank stays blank."""
    if not isinstance(value, pd.Series):
        return pd.NA if pd.isna(value) else function(np.float64(value))
    numbers = value.to_numpy(dtype=float, na_value=np.nan)
    with np.errstate(all="ignore"):
        return pd.Series(function(numbers), index=value.index, dtype="float64[pyarrow]")
