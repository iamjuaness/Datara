def split_text(column, separator, count, from_end=False):
    """Splits texts into columns. A part without text is blank."""
    separator = separator if separator.strip() else None

    def parts(text):
        cut = text.strip().rsplit if from_end else text.split
        found = [part.strip() or None for part in cut(separator, count - 1)]
        return found + [None] * (count - len(found))

    rows = [[None] * count if pd.isna(text) else parts(text) for text in column]
    return [
        pd.Series([row[i] for row in rows], index=column.index, dtype="large_string[pyarrow]")
        for i in range(count)
    ]
