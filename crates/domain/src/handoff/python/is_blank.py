def is_blank(value):
    return value.isna() if isinstance(value, pd.Series) else bool(pd.isna(value))
