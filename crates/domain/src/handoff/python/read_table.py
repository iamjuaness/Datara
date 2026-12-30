def read_table(file):
    """Reads a table with types that keep whole numbers and blanks."""
    return pd.read_parquet(FOLDER / file, dtype_backend="pyarrow")
