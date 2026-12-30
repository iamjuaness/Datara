def read_decimal(column):
    """Reads decimal numbers. Other texts are blank."""
    number = re.compile(r"[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?|[+-]?(inf|infinity|nan)", re.I)
    return each_text(column, lambda t: float(t) if number.fullmatch(t) else None, "float64")
