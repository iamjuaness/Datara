def interpolate(column, whole_number=False):
    """Fills the blanks on the straight line between the near values."""
    known = np.flatnonzero(column.notna())
    if len(known) < 2:
        return column
    numbers = column.to_numpy(dtype=float, na_value=np.nan)
    line = np.interp(np.arange(len(column)), known, numbers[known], left=np.nan, right=np.nan)
    if whole_number:
        line = round_half(line, 0)
    return column.fillna(pd.Series(line, index=column.index, dtype="float64[pyarrow]").astype(column.dtype))
