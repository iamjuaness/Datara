def whole(value):
    """Removes the decimals. A number that does not fit is blank."""
    if not isinstance(value, pd.Series):
        return pd.NA if pd.isna(value) else int(value)
    numbers = np.trunc(value.to_numpy(dtype=float, na_value=np.nan))
    numbers[~(np.abs(numbers) < 2.0**63)] = np.nan
    return pd.Series(numbers, index=value.index, dtype="float64[pyarrow]").astype("int64[pyarrow]")
