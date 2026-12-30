def by_group(df, by, results):
    """Makes one row for each group. The groups keep the order of their first row."""
    groups = list(df.groupby(by, sort=False, dropna=False)) if by else [((), df)]
    columns = {}
    for i, name in enumerate(by):
        columns[name] = pd.Series([key[i] for key, _ in groups], dtype=df[name].dtype)
    for name, result in results.items():
        values = pa.array([result(rows) for _, rows in groups], from_pandas=True)
        columns[name] = pd.Series(values, dtype=pd.ArrowDtype(values.type))
    return pd.DataFrame(columns)
