def outliers(column):
    """The rows with a number below Q1 - 1.5 IQR or above Q3 + 1.5 IQR."""
    numbers = column.to_numpy(dtype=float, na_value=np.nan)
    finite = np.isfinite(numbers)
    if not finite.any():
        return pd.Series(False, index=column.index)
    q1, q3 = np.quantile(numbers[finite], [0.25, 0.75])
    far = 1.5 * (q3 - q1)
    return pd.Series(finite & ((numbers < q1 - far) | (numbers > q3 + far)), index=column.index)
