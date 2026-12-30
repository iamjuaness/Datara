# A half goes away from zero. The function `round` of R goes to the even number.
round_half <- function(x, digits) {
  scaled <- x * 10^digits
  below <- trunc(scaled)
  (below + ifelse(abs(scaled - below) >= 0.5, sign(scaled), 0)) / 10^digits
}
