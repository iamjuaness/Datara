def read_dates(column, pattern, time=False):
    """Reads dates. A text that does not fit the pattern is blank."""

    def read(text):
        try:
            found = dt.datetime.strptime(text, pattern)
        except ValueError:
            return None
        return found if time else found.date()

    return each_text(column, read, "timestamp[us]" if time else "date32")
