# Uses a function on this row and the rows before it.
moving <- function(x, size, calculate) {
  vapply(seq_along(x), \(i) {
    near <- x[max(1, i - size + 1):i]
    near <- near[!is.na(near)]
    if (length(near)) as.numeric(calculate(near)) else NA_real_
  }, numeric(1))
}
