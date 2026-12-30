# Reads numbers with currency signs. `45%` is 0.45 and `(12)` is -12.
read_numbers <- function(x, decimal_comma = FALSE, unit = NULL) {
  x <- strip(x)
  if (!is.null(unit)) {
    ends <- is_true(endsWith(tolower(x), tolower(unit)))
    x[ends] <- strip(substr(x[ends], 1, nchar(x[ends]) - nchar(unit)))
  }
  digits <- gsub("[\\h\\v$€£¥₹%()']", "", x, perl = TRUE)
  if (decimal_comma) {
    digits <- gsub(",", ".", gsub(".", "", digits, fixed = TRUE), fixed = TRUE)
  } else {
    digits <- gsub(",", "", digits, fixed = TRUE)
  }
  numbers <- read_decimal(digits)
  numbers <- ifelse(is_true(endsWith(x, "%")), numbers / 100, numbers)
  ifelse(is_true(startsWith(x, "(")), -numbers, numbers)
}
