def is_total(column):
    """The texts that start with a word for a total, for example `Subtotal North`."""
    word = re.compile(r"\s*(grand |gran |sub-?)?(total|totals|totales)\b", re.IGNORECASE)
    return is_true(each_text(column, lambda text: bool(word.match(text)), "bool"))
