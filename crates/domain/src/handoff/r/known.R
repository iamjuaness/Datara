# Uses a function on the values that are not blank. Without values, the result is blank.
known <- function(calculate, x) {
  x <- x[!is.na(x)]
  if (length(x)) calculate(x) else NA
}
