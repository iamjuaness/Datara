def cut_points(column, count, equal_width, whole_number=False):
    """Finds the numbers between the ranges."""
    numbers = column.to_numpy(dtype=float, na_value=np.nan)
    numbers = np.sort(numbers[np.isfinite(numbers)])
    if len(numbers) == 0:
        return []
    if not equal_width:
        return [numbers[i * len(numbers) // count] for i in range(1, count)]
    low, high = numbers[0], numbers[-1]
    points = np.array([low + (high - low) * (i / count) for i in range(1, count)])
    if whole_number:
        return list(np.ceil(points))
    if high == low:
        return list(points)
    # The points have three significant digits of the width of a range.
    digits = np.clip(2 - np.floor(np.log10((high - low) / count)), 0, 12)
    return list(round_half(points, digits))
