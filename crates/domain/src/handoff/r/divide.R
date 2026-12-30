# A division by zero is blank.
divide <- function(a, b) {
  result <- a / b
  result[is.na(b) | b == 0] <- NA
  result
}
