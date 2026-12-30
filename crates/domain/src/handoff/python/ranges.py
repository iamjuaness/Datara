def ranges(column, points, names):
    """Gives the name of the range of each number. A limit belongs to the upper range."""
    numbers = column.to_numpy(dtype=float, na_value=np.nan)
    places = np.searchsorted(points, numbers, side="right")
    found = [None if np.isnan(x) else names[i] for x, i in zip(numbers, places)]
    return pd.Series(found, index=column.index, dtype="large_string[pyarrow]")
