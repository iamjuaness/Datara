def group_numbers(df, by=(), bands=()):
    """Gives a number to the group of each row. A blank is a group too."""
    keys = {f"key_{i}": df[name] for i, name in enumerate(by)}
    for i, (name, limits) in enumerate(bands):
        numbers = df[name].to_numpy(dtype=float, na_value=np.nan)
        places = np.searchsorted(limits, numbers, side="right")
        keys[f"range_{i}"] = np.where(df[name].isna(), -1, places)
    keys = pd.DataFrame(keys, index=df.index)
    return keys.groupby(list(keys.columns), sort=False, dropna=False).ngroup()
