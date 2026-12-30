def join(df, other, how, on, prefix=None):
    """Adds the columns of another table. A blank key has no match."""
    keys = [right for _, right in on]
    other = other.dropna(subset=keys)
    if prefix is None:
        added = other.drop(columns=keys)
        added = added.rename(columns={c: f"{c}_right" for c in added.columns if c in df.columns})
    else:
        added = other.add_prefix(prefix)
    marks = [f"__key_{i}" for i in range(len(keys))]
    other = pd.concat([other[keys].set_axis(marks, axis=1), added], axis=1)
    found = df.merge(other, how=how, left_on=[left for left, _ in on], right_on=marks)
    return found.drop(columns=marks)
