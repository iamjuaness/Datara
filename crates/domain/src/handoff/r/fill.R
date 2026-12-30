# Writes the value in the blank cells.
fill <- function(x, value) {
  x[is.na(x)] <- value
  x
}
