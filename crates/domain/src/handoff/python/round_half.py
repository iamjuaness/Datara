def round_half(value, digits):
    """A half goes away from zero. The function `round` of Python goes to the even number."""
    scaled = value * 10.0**digits
    below = np.trunc(scaled)
    return (below + np.where(np.abs(scaled - below) >= 0.5, np.sign(scaled), 0)) / 10.0**digits
