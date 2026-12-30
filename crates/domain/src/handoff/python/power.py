def power(a, b):
    if isinstance(a, pd.Series):
        return a.astype("float64[pyarrow]") ** b
    if pd.isna(a) or (not isinstance(b, pd.Series) and pd.isna(b)):
        return pd.NA
    return np.float64(a) ** b
