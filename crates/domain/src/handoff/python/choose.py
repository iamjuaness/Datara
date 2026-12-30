def choose(condition, yes, no):
    """Gives `yes` where the condition is true, and `no` in the other rows."""
    rows = is_true(condition)
    if not isinstance(rows, pd.Series):
        return yes if rows else no

    def values(x):
        if isinstance(x, pd.Series):
            return pa.chunked_array(pa.array(x))
        return pa.scalar(None if pd.isna(x) else x)

    result = pc.if_else(pa.array(rows), values(yes), values(no))
    return pd.Series(result, index=rows.index, dtype=pd.ArrowDtype(result.type))
