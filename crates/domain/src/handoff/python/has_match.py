def has_match(df, other, on):
    """Tells if the key of each row is in the other table. A blank key has no match."""
    marks = [f"__key_{i}" for i in range(len(on))]
    keys = other[[right for _, right in on]].set_axis(marks, axis=1).dropna().drop_duplicates()
    own = df[[left for left, _ in on]].set_axis(marks, axis=1)
    found = own.merge(keys, how="left", on=marks, indicator=True)
    return pd.Series(found["_merge"].to_numpy() == "both", index=df.index)
