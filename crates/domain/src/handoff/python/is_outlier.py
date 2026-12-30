def is_outlier(column, low, high):
    numbers = column.to_numpy(dtype=float, na_value=np.nan)
    far = np.isfinite(numbers) & ((numbers < low) | (numbers > high))
    return pd.Series(far, index=column.index)
