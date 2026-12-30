def add_rows(df, other):
    """Adds the rows of another table. A column that a table does not have is blank."""
    tables = [pa.Table.from_pandas(x, preserve_index=False) for x in (df, other)]
    return pa.concat_tables(tables, promote_options="permissive").to_pandas(types_mapper=pd.ArrowDtype)
