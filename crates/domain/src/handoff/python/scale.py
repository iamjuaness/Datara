def scale(column, how):
    """Changes the scale of the numbers."""
    numbers = column.to_numpy(dtype=float, na_value=np.nan)
    finite = numbers[np.isfinite(numbers)]
    if how == "log":
        found = np.log(numbers, where=numbers > 0, out=np.full(len(numbers), np.nan))
    elif len(finite) == 0:
        found = np.full(len(numbers), np.nan)
    else:
        if how == "standard":
            center, spread = finite.mean(), finite.std(ddof=1) if len(finite) > 1 else 0
        elif how == "min_max":
            center, spread = finite.min(), finite.max() - finite.min()
        else:
            q1, center, q3 = np.quantile(finite, [0.25, 0.5, 0.75])
            spread = q3 - q1
        found = (numbers - center) / (spread if spread > 0 else 1)
    return pd.Series(found, index=column.index, dtype="float64[pyarrow]")
