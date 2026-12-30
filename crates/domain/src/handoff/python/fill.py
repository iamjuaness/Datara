def fill(column, value, whole_number=False, nearest=False):
    """Writes the value in the blank cells. With `nearest`, a half goes away from zero."""
    if value is None or pd.isna(value):
        return column
    if nearest:
        value += 0.5 if value >= 0 else -0.5
    return column.fillna(int(value) if whole_number else value)
