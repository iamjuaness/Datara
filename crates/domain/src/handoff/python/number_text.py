def number_text(column):
    """Writes decimal numbers as text, for example `1.0`."""
    size = column.abs()
    if is_true((size >= 1e16) | ((size > 0) & (size < 1e-4))).any():
        raise ValueError("A number is too large or too small to be the same text in pandas.")
    return each_text(column, lambda number: repr(float(number)))
