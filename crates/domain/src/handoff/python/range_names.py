def range_names(column, points):
    """Writes the names of the ranges, for example `18-30`."""
    if len(points) == 0:
        return ["All"]
    numbers = column.to_numpy(dtype=float, na_value=np.nan)
    numbers = numbers[np.isfinite(numbers)]
    limits = [numbers.min(), *points, numbers.max()]

    def name(low, high):
        a, b = (np.format_float_positional(x, trim="-") for x in (low, high))
        if low == high:
            return a
        return f"{a} to {b}" if low < 0 or high < 0 else f"{a}-{b}"

    return [name(low, high) for low, high in zip(limits, limits[1:])]
