def window(df, function, by=(), order_by=None, descending=False):
    """Uses a function on the rows of each group. The rows keep their order in the table."""
    rows = df
    if order_by is not None:
        rows = df.sort_values(order_by, ascending=not descending, kind="stable", na_position="last")
    groups = [part for _, part in rows.groupby(group_numbers(df, by))] if by else [rows]
    parts = []
    for part in groups:
        result = function(part)
        if not isinstance(result, pd.Series):
            kind = "float64[pyarrow]" if result is pd.NA else "int64[pyarrow]"
            result = pd.Series(result, index=part.index, dtype=kind)
        parts.append(result)
    return pd.concat(parts).reindex(df.index) if parts else function(df)
