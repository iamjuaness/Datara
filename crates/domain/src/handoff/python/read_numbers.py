def read_numbers(column, decimal_comma=False, unit=None):
    """Reads numbers with currency signs. `45%` is 0.45 and `(12)` is -12."""

    def clean(text):
        text = text.strip()
        if unit:
            text = re.sub(rf"\s*{re.escape(unit)}\s*$", "", text, count=1, flags=re.IGNORECASE)
        return text

    def digits(text):
        text = re.sub(r"[\s$€£¥₹%()']", "", text)
        return text.replace(".", "").replace(",", ".") if decimal_comma else text.replace(",", "")

    column = each_text(column, clean)
    numbers = read_decimal(each_text(column, digits))
    numbers = choose(column.str.endswith("%"), numbers / 100, numbers)
    return choose(column.str.startswith("("), -numbers, numbers)
