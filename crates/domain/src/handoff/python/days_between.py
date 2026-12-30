def days_between(after, before):
    """The time between two dates in days."""
    a, b = (x.to_numpy(dtype="datetime64[ms]") for x in (after, before))
    return pd.Series((a - b) / np.timedelta64(1, "D"), index=after.index, dtype="float64[pyarrow]")
