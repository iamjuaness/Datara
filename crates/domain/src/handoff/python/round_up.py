def round_up(value, digits):
    """Rounds away from zero."""
    scaled = value * 10.0**digits
    return np.where(scaled < 0, np.floor(scaled), np.ceil(scaled)) / 10.0**digits
