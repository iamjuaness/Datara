# Rounds away from zero.
round_up <- function(x, digits) {
  scaled <- x * 10^digits
  ifelse(scaled < 0, floor(scaled), ceiling(scaled)) / 10^digits
}
