def each_text(column, change, kind="large_string"):
    """Changes each text. A blank stays blank."""
    values = [None if pd.isna(text) else change(text) for text in column]
    return pd.Series(values, index=column.index, dtype=f"{kind}[pyarrow]")
