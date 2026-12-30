def outlier_limits(df, column, method, limit, by=()):
    """Gives the smallest and the largest usual value for each row."""

    def limits(numbers):
        numbers = numbers[np.isfinite(numbers)]
        if len(numbers) == 0:
            return np.nan, np.nan
        if method == "iqr":
            q1, q3 = np.quantile(numbers, [0.25, 0.75])
            return q1 - limit * (q3 - q1), q3 + limit * (q3 - q1)
        if method == "percentile":
            return tuple(np.quantile(numbers, [limit / 100, 1 - limit / 100]))
        if method == "zscore":
            center = numbers.mean()
            spread = numbers.std(ddof=1) if len(numbers) > 1 else 0
        else:
            center = np.median(numbers)
            spread = np.median(np.abs(numbers - center)) / 0.6745
        # Values that are all equal have no outliers.
        distance = limit * spread if spread > 0 else np.nan
        return center - distance, center + distance

    numbers = df[column].to_numpy(dtype=float, na_value=np.nan)
    if not by:
        return limits(numbers)
    low, high = np.empty(len(df)), np.empty(len(df))
    groups = group_numbers(df, by).to_numpy()
    for group in np.unique(groups):
        rows = groups == group
        low[rows], high[rows] = limits(numbers[rows])
    return low, high
