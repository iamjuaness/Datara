def join(df, other, how, on, prefix=None):
    """Adds the columns of another table. A blank key has no match."""
    keys = [right for _, right in on]
    if prefix is None:
        added = other.drop(columns=keys)
        added = added.rename(columns={c: f"{c}_right" for c in added.columns if c in df.columns})
    else:
        added = other.add_prefix(prefix)
    names = [left for left, _ in on]
    marks = [f"__key_{i}" for i in range(len(on))]
    other = pd.concat([other[keys].set_axis(marks, axis=1), added], axis=1)
    found = df.merge(
        other.dropna(subset=marks),
        how="inner" if how == "inner" else "left",
        left_on=names,
        right_on=marks,
    ).drop(columns=marks)
    if how == "full":
        rest = other[~has_match(other, df, list(zip(marks, names)))]
        found = add_rows(found, rest.rename(columns=dict(zip(marks, names))))
    return found
