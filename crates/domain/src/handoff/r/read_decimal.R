# Reads decimal numbers. Other texts are blank.
read_decimal <- function(x) {
  x[!grepl("^[+-]?([0-9]+\\.?[0-9]*|\\.[0-9]+)([eE][+-]?[0-9]+)?$", x)] <- NA
  as.numeric(x)
}
