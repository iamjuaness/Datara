# Changes each outlier to the nearest limit.
cap <- function(x, limits, whole_number = FALSE) {
  far <- is_outlier(x, limits)
  if (whole_number) limits <- list(low = ceiling(limits$low), high = floor(limits$high))
  ifelse(far, pmin(pmax(x, limits$low), limits$high), x)
}
