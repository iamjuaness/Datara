def read_whole(column):
    """Reads whole numbers. Other texts are blank."""

    def read(text):
        number = int(text) if re.fullmatch(r"[+-]?[0-9]+", text) else None
        return number if number is not None and -(2**63) <= number < 2**63 else None

    return each_text(column, read, "int64")
