def coalesce(*values):
    """Gives the first value that is not blank."""
    result = values[0]
    for value in values[1:]:
        result = choose(is_blank(result), value, result)
    return result
