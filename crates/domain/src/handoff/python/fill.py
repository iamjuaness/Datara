def fill(column, value, whole_number=False):
    """Writes the value in the blank cells."""
    if value is None or pd.isna(value):
        return column
    return column.fillna(int(value) if whole_number else value)
