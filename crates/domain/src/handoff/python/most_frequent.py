def most_frequent(column):
    """The most frequent value. Of two values with the same count, the first one."""
    counts = column.dropna().value_counts(sort=False)
    return counts.index[counts.to_numpy().argmax()] if len(counts) else None
