def negate(condition):
    if isinstance(condition, pd.Series):
        return ~condition
    return pd.NA if pd.isna(condition) else not condition
