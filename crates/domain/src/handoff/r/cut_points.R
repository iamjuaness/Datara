# Finds the numbers between the ranges.
cut_points <- function(x, count, equal_width, whole_number = FALSE) {
  x <- sort(x[is.finite(x)])
  if (!length(x)) return(numeric(0))
  steps <- seq_len(count - 1)
  if (!equal_width) return(x[(steps * length(x)) %/% count + 1])
  low <- x[1]
  high <- x[length(x)]
  points <- low + (high - low) * (steps / count)
  if (whole_number) return(ceiling(points))
  if (high == low) return(points)
  # The points have three significant digits of the width of a range.
  digits <- min(max(2 - floor(log10((high - low) / count)), 0), 12)
  round_half(points, digits)
}
