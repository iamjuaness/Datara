# The most frequent value. Of two values with the same count, the first one.
most_frequent <- function(x) {
  values <- unique(x[!is.na(x)])
  if (length(values)) values[which.max(tabulate(match(x, values), length(values)))] else NA
}
