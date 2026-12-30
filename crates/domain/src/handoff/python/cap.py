def cap(column, low, high):
    """Changes each outlier to the nearest limit."""
    numbers = column.to_numpy(dtype=float, na_value=np.nan)
    if column.dtype.kind in "iu":
        low, high = np.ceil(low), np.floor(high)
    new = pd.Series(np.clip(numbers, low, high), index=column.index, dtype="float64[pyarrow]")
    return choose(is_outlier(column, low, high), new.astype(column.dtype), column)
