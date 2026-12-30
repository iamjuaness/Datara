def fill_groups(df, column, function, by=(), bands=(), overall=True):
    """Fills the blanks of each group. A group without values uses the complete column."""
    x = df[column]
    groups = group_numbers(df, by, bands)
    result = pd.concat([function(part) for _, part in x.groupby(groups)]).reindex(x.index)
    if overall:
        empty = x.notna().groupby(groups).transform("sum") == 0
        result = choose(empty, function(x), result)
    return result
