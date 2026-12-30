def check(df, file, ordered=True):
    """Stops the script if the table is not the same as the table of Datara."""
    expected = read_table(file)
    if list(df.columns) != list(expected.columns) or len(df) != len(expected):
        raise ValueError(f"The table is not the same as {file}: {df.shape} and {expected.shape}.")
    df = df.astype(expected.dtypes.to_dict())
    if not ordered:
        # The order of the rows after an inner join is not a rule in all tools.
        df = df.sort_values(list(df.columns), kind="stable")
        expected = expected.sort_values(list(expected.columns), kind="stable")
    for name in expected.columns:
        a, b = df[name].reset_index(drop=True), expected[name].reset_index(drop=True)
        if b.dtype.kind == "f":
            a, b = (x.to_numpy(dtype=float, na_value=np.nan) for x in (a, b))
            same = np.isclose(a, b, rtol=1e-9, atol=1e-9, equal_nan=True)
        else:
            same = is_true(a == b) | (a.isna() & b.isna())
        if not same.all():
            row = int(np.argmin(same)) + 1
            raise ValueError(f"The column {name} is not the same as in {file}. See row {row}.")
